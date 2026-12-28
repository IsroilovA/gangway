// The link to the hub: one WebSocket this Pi opens and keeps, with a channel for each request the hub passes on.
// It comes back by itself, whatever ended it.

import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "@earendil-works/pi-roam/v1/server";
import {
	BEAT_MS,
	type ChannelOpen,
	CLOSE,
	channelPath,
	decodeFrame,
	encodeData,
	encodeEnd,
	Heartbeat,
	HOST_CONTROL_MAX,
	HOST_PROTOCOL,
	HostMessage,
	isInvite,
	LINK_MESSAGE_MAX,
	linkPath,
	type Machines,
	parseHubMessage,
	type RequestHead,
	type SignInsTold,
} from "../../protocol/index.ts";
import type { LinkStatus } from "../contract.ts";
import type { Channel, ChannelLink, Target } from "./channel.ts";
import { type ForwardedPort, plainAnswer, programHeaders } from "./forward.ts";
import { httpChannel } from "./http-channel.ts";
import type { Mark } from "./mark.ts";
import { socketChannel } from "./socket-channel.ts";

/** The hub, and who this Pi is there. */
export type Membership = { readonly hub: string; readonly host: string; readonly secret: string };

type IsWebhook = (request: RequestHead) => boolean;

type Parts = {
	readonly membership: Membership;
	readonly mark: Mark;
	/** Pi's local port, once it listens. */
	readonly port: () => number | undefined;
	/** The port of a dev server the hub names. */
	readonly forwarded: ForwardedPort;
	/** Whether a plugin of this Pi has a webhook there, now. */
	readonly isWebhook: IsWebhook;
	readonly show: (status: LinkStatus) => void;
	/** The hub's computers, all of them. */
	readonly computers: (all: Machines) => void;
	/** Since when people are signed in at the hub. */
	readonly signIns: (told: SignInsTold) => void;
	/** For Pi's log: why a link ended. Not told again while it is the same one and no link worked since. */
	readonly report: (why: string) => void;
};

const HANDSHAKE_MS = 20_000;
/** Short: whoever has this Pi open waits for it, and asking a hub that is away costs next to nothing. */
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 5_000;
/** How often a hub is asked again where only a person changes something: one that doesn't know this Pi, or has another version. */
const RARELY_MS = 5 * 60_000;

/** How one link ended. `worked`: it did what it is for, so there is no reason to wait long for the next. */
type Ended = { readonly worked: boolean; readonly status: LinkStatus; readonly why: string };

/** Keeps the link until `signal` aborts. Resolves then, with everything closed. */
export async function keepLink(parts: Parts, signal: AbortSignal): Promise<void> {
	let wait = RETRY_MIN_MS;
	// A link of ours the hub still believes in is replaced. Once another Pi replaced ours, it isn't taken back: two copies
	// of one Pi would else take it from each other for ever.
	let replace = true;
	let reported = "";
	parts.show("connecting");
	while (!signal.aborted) {
		const { worked, status, why }: Ended = await new Link(parts, replace, signal).ended;
		if (signal.aborted) return;
		parts.show(status);
		if (worked || why !== reported) parts.report(why);
		reported = why;
		if (worked) {
			wait = RETRY_MIN_MS;
			replace = status !== "replaced";
		}
		const rarely = status === "unknown" || status === "mismatched";
		await sleep(rarely ? RARELY_MS : wait, undefined, { signal }).catch(() => {});
		wait = Math.min(wait * 2, RETRY_MAX_MS);
	}
}

/**
 * Whether they may have what a channel is for. Dev servers are the owner's alone. Someone who only joins gets the invite
 * page and nothing else, which the hub judged already. Someone the hub doesn't know gets the webhooks of this Pi's
 * plugins, which it alone knows.
 */
export function mayAsk(
	{ principal, kind, request, forward }: Pick<ChannelOpen, "principal" | "kind" | "request" | "forward">,
	isWebhook: IsWebhook,
): boolean {
	if (principal.kind === "owner") return true;
	if (forward !== undefined) return false;
	if (principal.kind === "guest") return true;
	return kind === "http" && (principal.kind === "joining" ? isInvite(request.path) : isWebhook(request));
}

/** One link, from its first byte to its last. */
class Link {
	readonly ended: Promise<Ended>;
	readonly #parts: Parts;
	readonly #socket: WebSocket;
	readonly #channels = new Map<string, Channel>();
	readonly #heartbeat = new Heartbeat(Date.now());
	#opened = false;
	/** Known before the close: a refusal's status, or what went wrong. */
	#refused: number | undefined;
	#why = "";

	constructor(parts: Parts, replace: boolean, signal: AbortSignal) {
		const { host, secret } = parts.membership;
		const { promise, resolve } = Promise.withResolvers<Ended>();
		this.ended = promise;
		this.#parts = parts;
		const socket = new WebSocket(this.#at(`${linkPath(host)}${replace ? "?replace=1" : ""}`), HOST_PROTOCOL, {
			headers: { authorization: `Bearer ${secret}` },
			handshakeTimeout: HANDSHAKE_MS,
			maxPayload: LINK_MESSAGE_MAX,
			perMessageDeflate: false,
			followRedirects: false,
		});
		this.#socket = socket;

		const timer = setInterval(() => this.#look(), BEAT_MS);
		const finish = (code: number, reason: string) => {
			clearInterval(timer);
			signal.removeEventListener("abort", stop);
			for (const channel of [...this.#channels.values()]) channel.close();
			this.#channels.clear();
			resolve(this.#endedBy(code, reason));
		};
		const stop = () => {
			if (socket.readyState === WebSocket.OPEN) socket.close(CLOSE.normal);
			else socket.terminate();
			finish(CLOSE.normal, "");
		};
		signal.addEventListener("abort", stop, { once: true });
		if (signal.aborted) stop();

		socket.on("open", () => {
			this.#opened = true;
			this.#heartbeat.heard(Date.now());
			parts.show("online");
		});
		socket.on("unexpected-response", (_request, response) => {
			this.#refused = response.statusCode;
			response.resume();
			socket.terminate();
		});
		// A close always follows.
		socket.on("error", (error: NodeJS.ErrnoException) => {
			this.#why ||= error.code ?? "the connection failed";
		});
		socket.on("message", (data: Buffer, binary: boolean) => {
			// Closing, it still reads what was on its way, for whoever may be gone.
			if (socket.readyState !== WebSocket.OPEN) return;
			this.#heartbeat.heard(Date.now());
			if (binary) this.#frame(data);
			else this.#control(data.toString("utf8"));
		});
		socket.on("close", (code, reason) => finish(code, reason.toString("utf8")));
	}

	/** `path` at the hub, for a WebSocket. */
	#at(path: string): URL {
		const url = new URL(path, this.#parts.membership.hub);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		return url;
	}

	#endedBy(code: number, reason: string): Ended {
		const removed = this.#refused === 401 || (this.#opened && code === CLOSE.refused);
		const mismatched = this.#refused === 426;
		const replaced = this.#refused === 409 || (this.#opened && code === CLOSE.replaced);
		return {
			// After a mistake in the protocol the next link may well make it again: that one waits longer.
			worked: this.#opened && code !== CLOSE.protocol,
			status: removed ? "unknown" : mismatched ? "mismatched" : replaced ? "replaced" : "offline",
			why:
				this.#refused !== undefined ? `the hub answered ${this.#refused}` : this.#why || `${code} ${reason}`.trim(),
		};
	}

	#look(): void {
		if (this.#socket.readyState !== WebSocket.OPEN) return;
		const verdict = this.#heartbeat.look(Date.now());
		if (verdict === "ping") this.#say({ version: 2, type: "ping" });
		if (verdict !== "lost") return;
		this.#why = "the hub fell silent";
		this.#socket.terminate();
	}

	/** Whether it may go. The hub would end the link over a message it doesn't take, whatever Pi or a plugin answered. */
	#say(message: HostMessage): boolean {
		const text = JSON.stringify(message);
		if (!HostMessage(message) || Buffer.byteLength(text) >= HOST_CONTROL_MAX) return false;
		this.#send(text);
		return true;
	}

	#send(data: string | Uint8Array): void {
		if (this.#socket.readyState === WebSocket.OPEN) this.#socket.send(data);
	}

	#frame(data: Buffer): void {
		const frame = decodeFrame(data);
		const channel = frame === undefined ? undefined : this.#channels.get(frame.channel);
		if (frame?.end) channel?.end?.();
		else if (frame !== undefined) channel?.data?.(frame.payload);
	}

	#control(text: string): void {
		const message = parseHubMessage(text);
		switch (message?.type) {
			case "ping":
				this.#say({ version: 2, type: "pong" });
				return;
			case "pong":
				return;
			case "connection_open":
				return this.#open(message);
			case "credit":
				return this.#channels.get(message.connection_id)?.credit?.(message.bytes);
			case "connection_close":
				return this.#channels.get(message.connection_id)?.close();
			case "machines":
				return this.#parts.computers(message.machines);
			case "sign_ins":
				return this.#parts.signIns(message);
		}
	}

	#linkOf(id: string): ChannelLink {
		return {
			data: (payload) => this.#send(encodeData(id, payload)),
			end: () => this.#send(encodeEnd(id)),
			// The channel's own words, addressed.
			say: (message) => this.#say({ ...message, version: 2, connection_id: id } as HostMessage),
			finished: () => void this.#channels.delete(id),
		};
	}

	/** Where a channel leads on this computer: to Pi, or to a dev server. */
	#target({ forward }: ChannelOpen): Target | undefined {
		const own = this.#parts.port();
		if (forward === undefined) return own === undefined ? undefined : { host: "127.0.0.1", port: own };
		const port = this.#parts.forwarded(forward);
		// Pi's own is never a dev server's, whatever port it has now.
		return port === undefined || port === own ? undefined : { host: "localhost", port };
	}

	#open(message: ChannelOpen): void {
		const id = message.connection_id;
		const link = this.#linkOf(id);
		const { mark, membership } = this.#parts;
		const isAllowed = mayAsk(message, this.#parts.isWebhook);
		// One answer for all that isn't theirs, there or not.
		if (!isAllowed && message.kind === "http") return plainAnswer(link, 401, "Not signed in.");
		const target = isAllowed ? this.#target(message) : undefined;
		if (target === undefined && message.forward !== undefined && message.kind === "http")
			return plainAnswer(link, 404, "This dev server has no address any more.");
		if (target === undefined || this.#channels.has(id)) {
			link.say({ type: "connection_close", code: CLOSE.failed });
			return;
		}
		const local = `${target.host}:${target.port}`;
		const headers =
			message.forward === undefined ? mark.headers(message, local, membership.hub) : programHeaders(message, local);
		const carried = { open: message, headers, ...target };
		try {
			const at = { url: this.#at(channelPath(membership.host, id)), secret: membership.secret };
			const channel = message.kind === "http" ? httpChannel(carried, link) : socketChannel(carried, at, link);
			this.#channels.set(id, channel);
		} catch {
			// What the browser sent can't be sent on: a header or a subprotocol that is none.
			link.say({ type: "connection_close", code: CLOSE.failed });
		}
	}
}

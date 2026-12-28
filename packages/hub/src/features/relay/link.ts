// One connected host: its socket, its heartbeat and its open channels. It passes on what each channel's two ends say,
// and closes them all when it ends. What a channel does with it is `http-channel.ts`'s and `socket-channel.ts`'s.

import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import {
	BEAT_MS,
	type ChannelOpen,
	type ChannelResponse,
	CLOSE,
	decodeFrame,
	encodeData,
	encodeEnd,
	Heartbeat,
	HOST_CONTROL_MAX,
	type HubMessage,
	type MachineMessage,
	PI_ENV_OWNER,
	type PiTold,
	type Principal,
	parseHostMessage,
	WINDOW_BYTES,
} from "@gangway/protocol";
import { WebSocket } from "ws";

/**
 * What opens a channel: who it is for, where the browser asked, its request, and the dev server it is for, if it is for
 * one. Without a request it is a Pi's own, to a machine.
 */
export type Opening = Pick<ChannelOpen, "principal" | "forward"> &
	Partial<Pick<ChannelOpen, "public_origin" | "request">>;

/** How a host wants to hear who a channel is for. All else is the same for Pis and machines. */
export type Naming = (principal: Principal) => MachineMessage["principal"];

export const asPi: Naming = (principal) => principal;

/** A machine knows its owner alone. Anyone else stays somebody it doesn't know, and is refused there too. */
export const asPiEnv: Naming = (principal) => (principal.kind === "owner" ? PI_ENV_OWNER : principal);

/** Whose a channel is. It ends as soon as they may no longer have it, which `stands` says at any moment. */
export type Holder = {
	/** Who they are: one person can't take all the channels of a host. */
	readonly who: string;
	readonly stands: () => boolean;
};

/** Whoever only joins or calls a webhook may be anyone. */
export const isStranger = ({ kind }: Principal): boolean => kind === "joining" || kind === "nobody";

/** Whose a channel for `principal` is. All who join are one, and so are all who call a webhook: they take none from others. */
export const holderOf = (principal: Principal, stands: Holder["stands"]): Holder => ({
	who: principal.kind === "guest" ? principal.who.id : principal.kind,
	stands,
});

type Closed = {
	/** It is over, and not by our own `close`: the close code, or `undefined` when the whole link is gone. */
	readonly closed: (code: number | undefined) => void;
};

/** What an HTTP channel hears from its host. After `closed` it hears nothing. */
export type HttpEvents = Closed & {
	readonly response: (head: ChannelResponse) => void;
	readonly data: (payload: Uint8Array) => void;
	readonly end: () => void;
	/** The host took this many of the bytes sent to it. */
	readonly credit: (bytes: number) => void;
};

/** What a WebSocket channel hears: its data goes over a socket of its own. */
export type SocketEvents = Closed & {
	/** The host's own socket for it, and the connection below. */
	readonly paired: (socket: WebSocket, connection: Duplex) => void;
	/** The bytes that wait in this hub for either side. */
	readonly waiting: () => number;
};

/** A channel as its opener uses it. After it closed, all of these do nothing. */
export type Channel = {
	readonly send: (payload: Uint8Array) => void;
	readonly end: () => void;
	readonly credit: (bytes: number) => void;
	/** Ends it, and tells the host. */
	readonly close: (code: number) => void;
	/** It came to its end on both sides. */
	readonly finished: () => void;
};

type Kind = ChannelOpen["kind"];
type Entry = {
	readonly kind: Kind;
	readonly holder: Holder;
	readonly window: number | undefined;
	readonly events: Closed & Partial<HttpEvents & SocketEvents>;
	paired: boolean;
};

/**
 * How many of each one host has open, and one person of them. A person's few browsers stay far below. Only the second
 * holds for the owner: guests can't lock them out.
 */
const OPEN_MAX: Readonly<Record<Kind, number>> = { http: 512, ws: 128 };
const OPEN_MAX_EACH: Readonly<Record<Kind, number>> = { http: 128, ws: 64 };

/**
 * How much of one request may be on its way, each way: a large file goes no faster than this much for each round trip to
 * the host. So the first requests of a host get far more than the least, and only as many as this hub has
 * memory for. Not more still: on a slow line every click waits behind it.
 */
const WINDOW_LARGE_BYTES = 1024 * 1024;
const LARGE_MAX = 16;

/** For a stranger: they send little, and what a flood of them sends waits on the link before what others ask. */
const WINDOW_SMALL_BYTES = 16 * 1024;

/**
 * How many bytes may wait for a host that doesn't read, whatever they are: bodies, also of uploads given up since, and
 * the answers to its pings. A little more than the windows of all the requests one person can have.
 */
const UNSENT_MAX_BYTES = 52 * 1024 * 1024;

/** How many bytes may wait in this hub for all WebSockets of one host together. */
const SOCKETS_WAITING_MAX = 128 * 1024 * 1024;

export class Link {
	readonly #socket: WebSocket;
	readonly #naming: Naming;
	readonly #channels = new Map<string, Entry>();
	readonly #timer: NodeJS.Timeout;
	readonly #heartbeat = new Heartbeat(Date.now());

	/** `broken`: told when the host breaks the protocol. `gone`: once, when the link has ended with everything on it. */
	constructor(
		socket: WebSocket,
		naming: Naming,
		{ broken, gone }: { readonly broken: () => void; readonly gone: () => void },
	) {
		this.#socket = socket;
		this.#naming = naming;
		this.#timer = setInterval(() => this.#look(), BEAT_MS);
		socket.on("message", (data: Buffer, binary) => {
			if (socket.readyState !== WebSocket.OPEN) return;
			this.#heartbeat.heard(Date.now());
			if (binary ? this.#frame(data) : this.#control(data)) return;
			// A host that breaks the protocol is broken as a whole. It comes back by itself, and starts afresh.
			broken();
			this.close(CLOSE.protocol, "Protocol error");
		});
		socket.on("error", () => socket.terminate());
		socket.on("close", () => {
			clearInterval(this.#timer);
			this.#endAll();
			gone();
		});
	}

	/** `window`: how much of it may be on its way, each way. */
	openHttp(opening: Opening, holder: Holder, events: HttpEvents): (Channel & { readonly window: number }) | undefined {
		const large = [...this.#channels.values()].filter(({ window }) => window === WINDOW_LARGE_BYTES);
		const window = isStranger(opening.principal)
			? WINDOW_SMALL_BYTES
			: large.length < LARGE_MAX
				? WINDOW_LARGE_BYTES
				: WINDOW_BYTES;
		const channel = this.#open("http", { ...opening, window }, holder, events);
		return channel && { ...channel, window };
	}

	openSocket(opening: Opening, holder: Holder, events: SocketEvents): Channel | undefined {
		return this.#open("ws", opening, holder, events);
	}

	/** `undefined`: too many are open, or this host is leaving. */
	#open(kind: Kind, opening: Opening & { window?: number }, holder: Holder, events: Entry["events"]) {
		const open = [...this.#channels.values()].filter((entry) => entry.kind === kind);
		const theirs = open.filter((entry) => entry.holder.who === holder.who);
		const isFull = open.length >= OPEN_MAX[kind] && opening.principal.kind !== "owner";
		if (isFull || theirs.length >= OPEN_MAX_EACH[kind]) return undefined;
		if (this.#socket.readyState !== WebSocket.OPEN) return undefined;
		const id = randomUUID();
		this.#channels.set(id, { kind, window: opening.window, events, holder, paired: false });
		const principal = this.#naming(opening.principal);
		this.#say({ version: 2, type: "connection_open", connection_id: id, kind, ...opening, principal });
		const whileOpen = (act: () => void) => {
			if (this.#channels.has(id)) act();
		};
		const channel: Channel = {
			send: (payload) => whileOpen(() => this.#send(encodeData(id, payload))),
			end: () => whileOpen(() => this.#send(encodeEnd(id))),
			credit: (bytes) => whileOpen(() => this.#say({ version: 2, type: "credit", connection_id: id, bytes })),
			close: (code) =>
				whileOpen(() => {
					this.#channels.delete(id);
					this.#say({ version: 2, type: "connection_close", connection_id: id, code });
				}),
			finished: () => void this.#channels.delete(id),
		};
		return channel;
	}

	tell(message: PiTold): void {
		this.#say(message);
	}

	/** Whether too much waits here for this host's WebSockets. The one that notices has to go. */
	socketsOverflow(): boolean {
		let waiting = 0;
		for (const { events } of this.#channels.values()) waiting += events.waiting?.() ?? 0;
		return waiting > SOCKETS_WAITING_MAX;
	}

	/** Gives the WebSocket channel `id` its host's socket, once. `undefined`: none waits for one. */
	pairing(id: string): SocketEvents["paired"] | undefined {
		const entry = this.#channels.get(id);
		if (entry === undefined || entry.paired) return undefined;
		entry.paired = true;
		return entry.events.paired;
	}

	/** Ends every channel whose holder may no longer have it. */
	recheck(): void {
		for (const [id, { holder, events }] of [...this.#channels]) {
			if (stands(holder)) continue;
			this.#channels.delete(id);
			this.#say({ version: 2, type: "connection_close", connection_id: id, code: CLOSE.refused });
			events.closed(CLOSE.refused);
		}
	}

	/** Ends the link and, at once, all that is open on it. */
	close(code: number, reason: string): void {
		this.#endAll();
		this.#socket.close(code, reason);
	}

	#endAll(): void {
		const all = [...this.#channels.values()];
		this.#channels.clear();
		for (const { events } of all) events.closed(undefined);
	}

	#say(message: HubMessage | MachineMessage): void {
		this.#send(JSON.stringify(message));
	}

	/** All that goes to the host goes here. */
	#send(message: string | Uint8Array): void {
		if (this.#socket.readyState !== WebSocket.OPEN) return;
		if (this.#socket.bufferedAmount > UNSENT_MAX_BYTES) this.#socket.terminate();
		else this.#socket.send(message);
	}

	#look(): void {
		const verdict = this.#heartbeat.look(Date.now());
		if (verdict === "lost") this.#socket.terminate();
		if (verdict === "ping") this.#say({ version: 2, type: "ping" });
	}

	// What comes for a channel that is over is no mistake: the host may not know yet.

	#frame(data: Buffer): boolean {
		const frame = decodeFrame(data);
		if (frame === undefined) return false;
		const events = this.#channels.get(frame.channel)?.events;
		if (frame.end) events?.end?.();
		else events?.data?.(frame.payload);
		return true;
	}

	#control(data: Buffer): boolean {
		const message = data.byteLength < HOST_CONTROL_MAX ? parseHostMessage(data.toString("utf8")) : undefined;
		switch (message?.type) {
			case undefined:
				return false;
			case "ping":
				this.#say({ version: 2, type: "pong" });
				return true;
			case "pong":
				return true;
			case "response":
				this.#channels.get(message.connection_id)?.events.response?.(message);
				return true;
			case "credit":
				this.#channels.get(message.connection_id)?.events.credit?.(message.bytes);
				return true;
			case "connection_close": {
				const entry = this.#channels.get(message.connection_id);
				this.#channels.delete(message.connection_id);
				entry?.events.closed(message.code ?? CLOSE.normal);
				return true;
			}
		}
	}
}

/** A holder who can't be asked now has no right to it that we know of. */
export function stands(holder: Holder): boolean {
	try {
		return holder.stands();
	} catch {
		return false;
	}
}

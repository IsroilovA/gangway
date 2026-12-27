// A host that does what a test says, also what a real one never would. It speaks the protocol by hand.

import {
	CHANNEL_PROTOCOL,
	type ChannelOpen,
	channelPath,
	decodeFrame,
	encodeData,
	encodeEnd,
	guestsPath,
	HOST_PROTOCOL,
	type HubMessage,
	linkPath,
	type MachineMessage,
	parseHubMessage,
	type Who,
} from "@gangway/protocol";
import { WebSocket } from "ws";
import { Browser } from "./browser.ts";

export type Heard = HubMessage | { readonly type: "data"; readonly channel: string; readonly bytes: number } | End;
type End = { readonly type: "end"; readonly channel: string };

export class ScriptedHost {
	readonly id: string;
	readonly secret: string;
	/** All the hub said on the link, in order. */
	readonly heard: Heard[] = [];
	/** The channels it was told of as machines are, which no Pi would understand. */
	readonly asMachine: MachineMessage[] = [];
	#link: WebSocket | undefined;
	readonly #port: number;
	readonly #hub: string;

	constructor(port: number, hub: string, id: string, secret: string) {
		this.#port = port;
		this.#hub = hub;
		this.id = id;
		this.secret = secret;
	}

	get link(): WebSocket {
		if (this.#link === undefined) throw new Error("not linked");
		return this.#link;
	}

	/** Opens the link. Rejects with the status the hub refuses it with. */
	async connect({ query = "?replace=1", protocol = HOST_PROTOCOL } = {}): Promise<void> {
		const socket = this.#dial(linkPath(this.id) + query, protocol);
		socket.on("message", (data: Buffer, binary) => {
			const frame = binary ? decodeFrame(data) : undefined;
			const message = binary ? undefined : parseHubMessage(data.toString("utf8"));
			if (message !== undefined) this.heard.push(message);
			else if (!binary) this.asMachine.push(JSON.parse(data.toString("utf8")));
			if (frame === undefined) return;
			this.heard.push(
				frame.end
					? { type: "end", channel: frame.channel }
					: { type: "data", channel: frame.channel, bytes: frame.payload.byteLength },
			);
		});
		await opened(socket);
		this.#link = socket;
	}

	/** This host's own socket for the WebSocket channel `channel`. */
	async pair(channel: string, secret = this.secret): Promise<WebSocket> {
		const socket = this.#dial(channelPath(this.id, channel), CHANNEL_PROTOCOL, secret);
		await opened(socket);
		return socket;
	}

	/** The next channel the hub opens for `path`. */
	async opened(path: string): Promise<ChannelOpen> {
		const all = () =>
			[...this.heard, ...this.asMachine].filter(
				(heard): heard is ChannelOpen => heard.type === "connection_open" && heard.request?.path === path,
			);
		await eventually(() => all().length > 0);
		return all().at(-1) as ChannelOpen;
	}

	/** Tells the hub whom this host lets in, by email or as said. Answers the hub's status. */
	async report(guests: readonly (string | Who)[], secret = this.secret): Promise<number> {
		const answer = await new Browser(this.#port).ask(`http://${this.#hub}${guestsPath(this.id)}`, {
			method: "PUT",
			headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
			body: JSON.stringify({
				guests: guests.map((each) => (typeof each === "string" ? { by: "email", id: each } : each)),
			}),
		});
		return answer.status;
	}

	say(channel: string, message: object): void {
		this.link.send(JSON.stringify({ version: 2, connection_id: channel, ...message }));
	}

	answer(channel: string, status = 200, headers: readonly (readonly [string, string])[] = []): void {
		this.say(channel, { type: "response", status, headers });
	}

	send(channel: string, bytes: Uint8Array): void {
		this.link.send(encodeData(channel, bytes));
	}

	end(channel: string): void {
		this.link.send(encodeEnd(channel));
	}

	/** The body bytes the hub sent on `channel` so far. */
	received(channel: string): number {
		return this.heard.reduce(
			(sum, heard) => sum + (heard.type === "data" && heard.channel === channel ? heard.bytes : 0),
			0,
		);
	}

	/** How many of the bytes sent on `channel` the hub said it took. */
	credited(channel: string): number {
		return this.heard.reduce(
			(sum, heard) => sum + (heard.type === "credit" && heard.connection_id === channel ? heard.bytes : 0),
			0,
		);
	}

	/** Whether the hub said that `channel` is over. */
	wasClosed(channel: string): boolean {
		return this.heard.some((heard) => heard.type === "connection_close" && heard.connection_id === channel);
	}

	#dial(path: string, protocol: string, secret = this.secret): WebSocket {
		return new WebSocket(`ws://127.0.0.1:${this.#port}${path}`, protocol, {
			headers: { host: this.#hub, authorization: `Bearer ${secret}` },
		});
	}
}

/** Resolves once `socket` is open. Rejects with the status it was refused with. */
export function opened(socket: WebSocket): Promise<void> {
	return new Promise((resolve, reject) => {
		socket.on("open", resolve);
		socket.on("unexpected-response", (_request, response) => {
			response.resume();
			reject(new Error(String(response.statusCode)));
		});
		socket.on("error", reject);
	});
}

/** The code `socket` closes with. */
export const closed = (socket: WebSocket): Promise<number> =>
	socket.readyState === WebSocket.CLOSED
		? Promise.resolve(1006)
		: new Promise((resolve) => {
				socket.on("close", resolve);
			});

/** Real time, also where a test has a clock of its own. */
const realTimeout = globalThis.setTimeout;

/** Waits until `isTrue`, and no longer than a test should. */
export async function eventually(isTrue: () => boolean | Promise<boolean>): Promise<void> {
	const until = performance.now() + 5_000;
	while (!(await isTrue())) {
		if (performance.now() > until) throw new Error("it didn't happen");
		await new Promise((resolve) => realTimeout(resolve, 5));
	}
}

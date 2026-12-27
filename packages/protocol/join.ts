// Two WebSockets joined into one: what comes on either goes out on the other, as it came. Each is held back while the
// other has much unsent, so a slow reader slows its own socket and nothing piles up here.

import { CLOSE } from "./messages.ts";

/** What joining needs of a WebSocket: `ws`'s, from wherever each end gets it. */
export type Joinable = {
	readonly readyState: number;
	readonly isPaused: boolean;
	pause(): void;
	resume(): void;
	send(data: Uint8Array, options: { binary: boolean }, sent: () => void): void;
	close(code: number, reason: Buffer | string): void;
	terminate(): void;
	on(event: "message", listener: (data: Buffer, binary: boolean) => void): unknown;
	on(event: "close", listener: (code: number, reason: Buffer) => void): unknown;
	on(event: "error", listener: () => void): unknown;
};

const HIGH_BYTES = 256 * 1024;
const LOW_BYTES = 64 * 1024;
const NO_REASON = "";

/** Joins two open sockets. Either's end ends the other, then `ended` is told, once. Answers how to end both. */
export function joinSockets(one: Joinable, other: Joinable, ended: () => void): (code: number) => void {
	let over = false;
	const end = (code: number, reason: Buffer | string) => {
		if (over) return;
		over = true;
		closeSocket(one, code, reason);
		closeSocket(other, code, reason);
		ended();
	};
	for (const [from, to] of [
		[one, other],
		[other, one],
	] as const) {
		let unsent = 0;
		from.on("message", (data, binary) => {
			unsent += data.byteLength;
			if (unsent > HIGH_BYTES) from.pause();
			to.send(data, { binary }, () => {
				unsent -= data.byteLength;
				if (from.isPaused && unsent <= LOW_BYTES) from.resume();
			});
		});
		from.on("close", (code, reason) => end(sendableCode(code), reason));
		from.on("error", () => end(CLOSE.failed, NO_REASON));
	}
	return (code) => end(code, NO_REASON);
}

const CONNECTING = 0;
const OPEN = 1;

/** Closes `socket` politely where it can be. A paused one is resumed first, or it never reads the answer. */
export function closeSocket(socket: Joinable, code: number, reason: Buffer | string = NO_REASON): void {
	if (socket.readyState === CONNECTING) socket.terminate();
	if (socket.readyState !== OPEN) return;
	socket.resume();
	socket.close(code, reason);
}

/** A code one socket ended with, as one that may be sent: some are only ever reported (1005 no code, 1006 cut off). */
export function sendableCode(code: number): number {
	if (code === 1005) return CLOSE.normal;
	const sendable = (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1006) || (code >= 3000 && code <= 4999);
	return sendable ? code : CLOSE.failed;
}

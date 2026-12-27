// One browser WebSocket joined to the socket its host opens for it. The browser's is accepted only once the host's is
// there, so what the host refuses is refused to the browser too.

import type { Duplex } from "node:stream";
import { CHANNEL_MESSAGE_MAX, CHANNEL_OPEN_MS, CLOSE, joinSockets } from "@gangway/protocol";
import { type WebSocket, WebSocketServer } from "ws";
import type { Upgrade } from "../../core/route.ts";
import type { Holder, Link, Opening } from "./link.ts";

/** For all WebSockets here. Whoever doesn't answer our close is cut off after a while, or the hub couldn't stop. */
export const SOCKET_OPTIONS = { noServer: true, perMessageDeflate: false, closeTimeout: 5_000 } as const;

/** A host never says which subprotocol its own server chose. It is asked for the first, so that is what it chose. */
const browsers = new WebSocketServer({
	...SOCKET_OPTIONS,
	maxPayload: CHANNEL_MESSAGE_MAX,
	handleProtocols: ([first]) => first ?? false,
});

export function carrySocket(
	link: Link,
	{ opening, holder }: { readonly opening: Opening; readonly holder: Holder },
	{ request, socket, head, refuse }: Upgrade,
): void {
	let stage: "waiting" | "joined" | "over" = "waiting";
	let endBoth: ((code: number) => void) | undefined;
	let waiting = () => 0;
	const overflow = () => {
		if (link.socketsOverflow()) endBoth?.(CLOSE.failed);
	};
	const fail = (status: number) => {
		if (stage !== "waiting") return;
		stage = "over";
		clearTimeout(timer);
		channel?.close(CLOSE.failed);
		refuse(status);
	};
	const timer = setTimeout(fail, CHANNEL_OPEN_MS, 504);

	const channel = link.openSocket(opening, holder, {
		waiting: () => waiting(),
		paired: (host, connection) => {
			if (stage !== "waiting") return host.terminate();
			stage = "joined";
			clearTimeout(timer);
			browsers.handleUpgrade(request, socket, head, (browser) => {
				endBoth = joinSockets(browser, host, () => channel?.finished());
				const sides = [incoming(browser, socket, overflow), incoming(host, connection, overflow)];
				waiting = () => sides.reduce((sum, side) => sum + side(), browser.bufferedAmount + host.bufferedAmount);
			});
			// Refused by `ws` as no proper WebSocket: it answered the browser itself.
			if (endBoth === undefined) {
				host.terminate();
				channel?.close(CLOSE.failed);
			}
		},
		closed: (code) => {
			endBoth?.(code ?? CLOSE.failed);
			fail(code === CLOSE.refused ? 403 : 502);
		},
	});
	if (channel === undefined) return fail(503);
	socket.on("close", () => fail(499));
}

/**
 * Counts what came of a message that isn't whole yet, which `ws` keeps until it is. `came` is told at each part.
 * `connection` is what `socket` reads from.
 */
function incoming(socket: WebSocket, connection: Duplex, came: () => void): () => number {
	let bytes = 0;
	socket.on("message", () => {
		bytes = 0;
	});
	connection.on("data", (part: Buffer) => {
		bytes += part.byteLength;
		came();
	});
	return () => (socket.readyState === socket.OPEN ? bytes : 0);
}

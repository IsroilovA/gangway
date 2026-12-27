// One WebSocket of a browser, joined to one at this Pi's local address. It goes over a socket of its own to the hub, so
// a slow one holds up nothing else. Pi's is opened first: what Pi refuses is refused to the browser too.

import { WebSocket } from "@earendil-works/pi-roam/v1/server";
import {
	CHANNEL_MESSAGE_MAX,
	CHANNEL_OPEN_MS,
	CHANNEL_PROTOCOL,
	CLOSE,
	closeSocket,
	joinSockets,
} from "../../protocol/index.ts";
import { BOTH, type Carried, type Channel, type ChannelLink } from "./channel.ts";
import { connectionsTo } from "./hub-api.ts";

/** Where the hub takes this channel's socket, and the secret it asks for. */
export type SocketAtHub = { readonly url: URL; readonly secret: string };

const OPTIONS = {
	maxPayload: CHANNEL_MESSAGE_MAX,
	perMessageDeflate: false,
	followRedirects: false,
	handshakeTimeout: CHANNEL_OPEN_MS,
	...BOTH,
};

/** As `ws` takes them: one that came several times as one, its values in a list, as HTTP allows. */
function joined(headers: Carried["headers"]): Record<string, string> {
	const all: Record<string, string> = {};
	for (const [name, value] of headers) all[name] = name in all ? `${all[name]}, ${value}` : value;
	return all;
}

/** Throws when what the browser offered are no subprotocols. */
export function socketChannel({ open, headers, host, port }: Carried, at: SocketAtHub, link: ChannelLink): Channel {
	const offered = open.request.headers
		.filter(([name]) => name.toLowerCase() === "sec-websocket-protocol")
		.flatMap(([, value]) => value.split(","))
		.map((protocol) => protocol.trim())
		.filter((protocol) => protocol !== "");
	// `ws` writes the host itself.
	const own = headers.filter(([name]) => name !== "host");
	const pi = new WebSocket(`ws://${host}:${port}${open.request.path}`, offered, {
		...OPTIONS,
		headers: joined(own),
	});
	let hub: WebSocket | undefined;
	let over = false;
	let endBoth: ((code: number) => void) | undefined;

	/** Ends it before the two are joined: the hub still waits, and is told why (`undefined`: it knows). */
	const fail = (code: number | undefined) => {
		if (over || endBoth !== undefined) return;
		over = true;
		closeSocket(pi, CLOSE.failed);
		if (hub !== undefined) closeSocket(hub, CLOSE.failed);
		if (code !== undefined) link.say({ type: "connection_close", code });
		link.finished();
	};

	pi.on("unexpected-response", (_request, response) => {
		response.resume();
		fail(response.statusCode === 401 || response.statusCode === 403 ? CLOSE.refused : CLOSE.failed);
	});
	pi.on("error", () => fail(CLOSE.failed));
	pi.on("close", () => fail(CLOSE.failed));
	pi.on("open", () => {
		if (over) return;
		// Nothing of Pi's is read until there is somewhere to pass it to.
		pi.pause();
		hub = new WebSocket(at.url, CHANNEL_PROTOCOL, {
			...OPTIONS,
			agent: connectionsTo(at.url),
			headers: { authorization: `Bearer ${at.secret}` },
		});
		hub.on("error", () => fail(CLOSE.failed));
		hub.on("close", () => fail(CLOSE.failed));
		hub.on("open", () => {
			if (over || hub === undefined) return;
			endBoth = joinSockets(pi, hub, link.finished);
			pi.resume();
		});
	});
	return {
		close: () => {
			endBoth?.(CLOSE.refused);
			fail(undefined);
		},
	};
}

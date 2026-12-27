// The relay: hosts connect here, and what browsers ask of a host is carried over its link.

import type { IncomingHttpHeaders } from "node:http";
import {
	CHANNEL_MESSAGE_MAX,
	channelPath,
	HOST_PROTOCOL,
	LINK_MESSAGE_MAX,
	linkPath,
	PI_ENV_LINK,
} from "@gangway/protocol";
import { WebSocketServer } from "ws";
import type { Feature } from "../../core/feature.ts";
import { socketRoute } from "../../core/route.ts";
import { asPi, asPiEnv, type Naming } from "./link.ts";
import { Relay } from "./relay.ts";
import { SOCKET_OPTIONS } from "./socket-channel.ts";

/** The links there are: a Pi's, and a machine's. */
const LINKS = new Map<string, Naming>([
	[HOST_PROTOCOL, asPi],
	[PI_ENV_LINK, asPiEnv],
]);

export function createRelay(parts: ConstructorParameters<typeof Relay>[0]): {
	readonly feature: Feature;
	readonly relay: Relay;
} {
	const relay = new Relay(parts);
	const links = serverFor(LINK_MESSAGE_MAX);
	const channels = serverFor(CHANNEL_MESSAGE_MAX);
	const feature: Feature = {
		recheck: () => relay.recheck(),
		stop: () => relay.stop(),
		sockets: [
			socketRoute({
				path: linkPath(":host"),
				access: "host",
				limit: { times: 60, perMs: 60_000 },
				handle: ({ host, query, headers }, { request, socket, head, refuse }) => {
					const naming = offered(headers).map((protocol) => LINKS.get(protocol))[0];
					// It is of another version, and says so to its owner by this.
					if (naming === undefined) return refuse(426);
					// Two copies of one Pi would else take the link from each other for ever.
					if (query.get("replace") !== "1" && relay.isOnline(host)) return refuse(409);
					links.handleUpgrade(request, socket, head, (link) => relay.connect(host, link, naming));
				},
			}),
			socketRoute({
				path: channelPath(":host", ":channel"),
				access: "host",
				handle: ({ host, params }, { request, socket, head, refuse }) => {
					const paired = relay.pairing(host, params.channel);
					if (paired === undefined) return refuse(404);
					channels.handleUpgrade(request, socket, head, (own) => paired(own, socket));
				},
			}),
		],
	};
	return { feature, relay };
}

const serverFor = (maxPayload: number) => new WebSocketServer({ ...SOCKET_OPTIONS, maxPayload });

/** The subprotocols a host offers, best first. `ws` takes the first. */
const offered = (headers: IncomingHttpHeaders): readonly string[] =>
	(headers["sec-websocket-protocol"] ?? "").split(",").map((protocol) => protocol.trim());

// The connection as Settings shows it: one thing in Global, seeded. Only people may manage it, and only an owner may
// change it (`server.ts`): agents get no tick, and so no tool.

import { lit, method, nul, obj, oneOf, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { gangwayPlugin } from "./plugin.ts";

/**
 * How the link to the hub stands. `offline`: it is tried again by itself. `unknown`: the hub refuses this Pi's secret,
 * most likely since it was removed there. `mismatched`: hub and plugin are of different versions. `replaced`: another Pi
 * holds the link with the same secret.
 */
export const LinkStatus = oneOf("connecting", "online", "offline", "unknown", "mismatched", "replaced");
export type LinkStatus = Static<typeof LinkStatus>;

export const ConnectionState = union([
	obj({
		kind: lit("none"),
		/** Why the last try came to nothing: its code ran out, or this Pi's vault didn't keep the secret. */
		failed: oneOf("no", "expired", "notKept"),
	}),
	obj({ kind: lit("pairing"), hub: str(), code: str(), approveAt: str() }),
	obj({ kind: lit("connected"), hub: str(), address: str(), link: LinkStatus }),
]);
export type ConnectionState = Static<typeof ConnectionState>;

export const ConnectRequest = obj({ hub: str({ max: 300 }), name: str({ max: 200 }) });

export const GangwayConnection = gangwayPlugin.thing("connection", {
	version: 1,
	seed: { name: "Gangway", input: {} },
	input: obj({}),
	state: {
		connection: ConnectionState,
		/** This computer's name, offered as the Pi's. */
		device: str(),
	},
	methods: {
		/** Asks the hub to connect this Pi. Answers once there is a code to approve. */
		connect: method(ConnectRequest),
		/** Gives up a pairing. */
		cancel: method(obj({})),
		/** Forgets the hub, here and there. */
		disconnect: method(obj({})),
	},
	ticks: {
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["connection", "device", "connect", "cancel", "disconnect"],
		},
	},
});

/** The hub this Pi is connected to, for the switcher. Only owners hold it: others may not be known there. */
export const GangwayHub = gangwayPlugin.remote("hub", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { hub: union([str(), nul()]) },
});

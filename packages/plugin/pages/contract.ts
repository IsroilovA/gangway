// Publishing pages at the hub, for agents: which tools they have, a switch for each, as Pi's own agent tools have them.
// A place in Pi switches them off for everyone in it, or Pi as a whole does.

import {
	agentTool,
	arr,
	bool,
	int,
	method,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { gangwayPlugin } from "../plugin.ts";

export const PAGE_SWITCHES = ["publish", "list", "delete"] as const;

export const PagesKind = gangwayPlugin.thing("pages", toolSwitches(PAGE_SWITCHES, "Published pages"));

/** What agents call each tool. */
export const PUBLISH = agentTool(PagesKind.name, "publish");
export const LIST = agentTool(PagesKind.name, "list");
export const DELETE = agentTool(PagesKind.name, "delete");

/** A page this Pi published. */
export const PublishedPage = obj({
	page: str(),
	title: str(),
	public: bool(),
	address: str(),
	bytes: int(),
	/** As `2026-12-27T10:00:00.000Z`. */
	publishedAt: str(),
});
export type PublishedPage = Static<typeof PublishedPage>;

/** What was published. `leftOut`: hidden files and folders that stayed behind. */
export const Publication = obj({ published: PublishedPage, leftOut: arr(str()) });
export type Publication = Static<typeof Publication>;

/** Held by a session's own worker for its agents. The hub and its secret stay on this side. */
export const PageTools = gangwayPlugin.remote("page-tools", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** `path`: a full one, on a machine the session's agents work on. */
		publish: method(
			obj({
				machine: MachineId,
				path: str(),
				title: str(),
				public: opt(bool()),
				page: opt(str()),
				name: opt(str()),
			}),
			Publication,
		),
		list: method(obj({}), obj({ pages: arr(PublishedPage) })),
		delete: method(obj({ page: str() })),
	},
});

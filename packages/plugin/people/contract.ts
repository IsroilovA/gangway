// The people an owner let in by email, for the page. Only owners hold it: not an Admin, and no agent.

import { arr, bool, method, nul, obj, PersonId, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { gangwayPlugin } from "../plugin.ts";

/** Someone on the list. `enters`: they have a role somewhere here. Without one there is nothing for them to open. */
export const Guest = obj({ id: str(), email: str(), enters: bool() });
export type Guest = Static<typeof Guest>;

/** As it was typed. */
export const Typed = obj({ email: str({ max: 300 }) });
export const Added = obj({ person: PersonId });
export const Named = obj({ id: str() });

export const GangwayPeople = gangwayPlugin.remote("people", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** In the order they were added. */
		guests: arr(Guest),
		/** The hub they sign in at, while this Pi is connected to one. */
		hub: union([str(), nul()]),
	},
	methods: {
		/** Puts an email on the list, or finds it there. Answers its person, to give a role to. */
		add: method(Typed, Added),
		/** Takes someone off the list, and out of this Pi at once. */
		remove: method(Named),
	},
});

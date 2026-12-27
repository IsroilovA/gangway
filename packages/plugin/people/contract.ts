// Who came in by a link, for the page. Only owners hold it: not an Admin, and no agent.

import { arr, obj, PersonId, Server, str } from "@earendil-works/pi-roam/v1";
import { gangwayPlugin } from "../plugin.ts";

/** One of Pi's people, by the email they sign in with at the hub. Their name and roles are Pi's. */
export const Guest = obj({ person: PersonId, email: str() });

export const GangwayPeople = gangwayPlugin.remote("people", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { guests: arr(Guest) },
});

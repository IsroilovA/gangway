// Who came in by a link, for the page. Only owners hold it: not an Admin, and no agent.

import { arr, obj, oneOf, PersonId, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { gangwayPlugin } from "../plugin.ts";

/** One of Pi's people, and who they are at the hub (`Who` in the protocol). Their name and roles are Pi's. */
export const Guest = obj({ person: PersonId, who: obj({ by: oneOf("email", "admission"), id: str() }) });

export type Guest = Static<typeof Guest>;

export const GangwayPeople = gangwayPlugin.remote("people", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { guests: arr(Guest) },
});

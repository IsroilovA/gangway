// The hub's first page: the Pis you may open. It keeps nothing: each fact comes from its owner.

import type { OpenPi } from "@gangway/protocol";
import type { Someone } from "../../core/access.ts";
import { json } from "../../core/answer.ts";
import type { Feature } from "../../core/feature.ts";
import { route } from "../../core/route.ts";

export function createHome(openTo: (person: Someone) => readonly OpenPi[]): Feature {
	return {
		pages: [{ path: "/", access: "signed-in" }],
		routes: [
			route({
				method: "GET",
				path: "/api/pis",
				access: "signed-in",
				watched: true,
				handle: ({ person }) => json(openTo(person)),
			}),
		],
	};
}

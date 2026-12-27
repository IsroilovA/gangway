// Guests: a Pi says whom it lets in besides the owner. The hub asks this at every sign-in and every opening, and has no
// say in it: no list to edit, no roles.

import { GuestReport, guestsPath } from "@gangway/protocol";
import { done } from "../../core/answer.ts";
import type { Database } from "../../core/database.ts";
import type { Feature } from "../../core/feature.ts";
import { route } from "../../core/route.ts";
import { GUEST_TABLES, Guests } from "./guests.ts";

type Parts = {
	readonly database: Database;
	/** A host reported: whoever it no longer names has to go. */
	readonly onReported: () => void;
};

export function createGuests({ database, onReported }: Parts) {
	const guests = new Guests(database);
	const feature: Feature = {
		tables: GUEST_TABLES,
		routes: [
			route({
				method: "PUT",
				path: guestsPath(":host"),
				access: "pi",
				body: GuestReport,
				handle: ({ host, body }) => {
					guests.replace(host, body);
					onReported();
					return done;
				},
			}),
		],
	};
	return { feature, guests };
}

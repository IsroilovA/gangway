// Tells the Pis since when their people are signed in here. A Pi gives each browser a sign-in of its own, which would
// outlast the one at the hub: with this it ends those that can't belong to one that still stands.

import type { Hosts } from "../hosts/hosts.ts";
import type { Relay } from "../relay/relay.ts";

type Parts = {
	readonly hosts: Hosts;
	readonly relay: Relay;
	readonly owner: string;
	/** The emails a host lets in. */
	readonly guestsOf: (host: string) => readonly string[];
	/** When the oldest sign-in of `email` that still stands began. */
	readonly since: (email: string) => number | undefined;
};

/** All of them to each Pi that is here, or to `only` this one. One that isn't here is told when it comes. */
export const signInTeller =
	({ hosts, relay, owner, guestsOf, since }: Parts) =>
	(only?: string): void => {
		const now = Date.now();
		// How long ago, and not when: the Pi's clock may be another.
		const standing = (email: string) => {
			const began = since(email);
			return began === undefined ? {} : { ago: Math.max(0, now - began) };
		};
		for (const { id } of hosts.ofKind("pi")) {
			if (only !== undefined && only !== id) continue;
			const guests = guestsOf(id).map((email) => ({ email, ...standing(email) }));
			relay.tell(id, { version: 2, type: "sign_ins", owner: standing(owner), guests });
		}
	};

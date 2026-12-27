// Who may come in through the hub besides the owner. We keep nothing about them: someone who uses an invite link becomes
// one of Pi's people, with what the hub named them by as their identity, and Pi has the roles.

import {
	arr,
	contribute,
	type FacetHost,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { Who } from "../../protocol/index.ts";
import { messages } from "../messages.ts";
import { gangwayPlugin } from "../plugin.ts";
import { Guest } from "./contract.ts";

/** Server code of this plugin only. It checks no caller. */
export const Guests = gangwayPlugin.local("guests", {
	version: 1,
	params: {},
	members: {
		/** Those who have a role somewhere here: without one there is nothing to open. Those with an email come first. */
		guests: arr(Guest),
	},
});

/** Under these names Pi knows their identities, by what the hub knows them by. Its id for them is the subject. */
export const PROVIDERS: Readonly<Record<Who["by"], string>> = {
	email: gangwayPlugin.id("email"),
	admission: gangwayPlugin.id("admission"),
};

/** Far more than there are: Pi keeps the identities of people who are gone. */
const ROWS_MAX = 100_000;

export function serveGuests(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Guests, (_params, self) => {
		const { identities } = self.get(SignInFlow, {});
		const emails = self.liveQuery(identities.ofProvider, { provider: PROVIDERS.email }, { first: ROWS_MAX });
		// An admission lasts as long as its sign-ins: there is nothing to sign in with again.
		const { rows } = self.get(SignIns, {});
		const admissions = self.liveQuery(rows.ofProvider, { provider: PROVIDERS.admission }, { first: ROWS_MAX });
		const roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
		return {
			guests: self.derive([emails, admissions, roles], ([known, signedIn, persons]) => {
				const withRole = new Set(persons);
				const byEmail = known.rows.map(({ person, subject }) => guest(person, "email", subject));
				// The first to come first: the hub takes only so many, and a later one puts none of them out.
				const alone = signedIn.rows
					.toSorted((one, other) => one.createdAt - other.createdAt)
					.flatMap(({ principal, subject }) =>
						principal.kind === "person"
							? [[subject, guest(principal.person, "admission", subject)] as const]
							: [],
					);
				return [...byEmail, ...new Map(alone).values()].filter(({ person }) => withRole.has(person));
			}),
		};
	});
	// An object each: one may contribute only once, and Pi finds out only when it reloads the plugin.
	for (const name of Object.values(PROVIDERS))
		contribute(host, `${name}-sign-in`, (self) => {
			self.contribute(SignInProviders, { name, title: messages.message("signedInThrough"), routes: {} });
		});
}

const guest = (person: PersonId, by: Who["by"], id: string): Guest => ({ person, who: { by, id } });

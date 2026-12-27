// Who may come in through the hub besides the owner. We keep nothing about them: someone who uses an invite link becomes
// one of Pi's people with the email the hub named as their identity, and Pi has the roles.

import { arr, contribute, type FacetHost, PI_WORKSPACE, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignInProviders } from "@earendil-works/pi-roam/v1/server/sign-in";
import { messages } from "../messages.ts";
import { gangwayPlugin } from "../plugin.ts";
import { Guest } from "./contract.ts";

/** Server code of this plugin only. It checks no caller. */
export const Guests = gangwayPlugin.local("guests", {
	version: 1,
	params: {},
	members: {
		/** Those who have a role somewhere here: without one there is nothing to open. By email. */
		guests: arr(Guest),
	},
});

/** Under this name Pi knows their identities, with the email as the subject. */
export const GUEST = gangwayPlugin.id("email");

/** Far more than there are: Pi keeps the identities of people who are gone. */
const IDENTITIES_MAX = 100_000;

export function serveGuests(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Guests, (_params, self) => {
		const { identities } = self.get(SignInFlow, {});
		const all = self.liveQuery(identities.ofProvider, { provider: GUEST }, { first: IDENTITIES_MAX });
		const roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
		return {
			guests: self.derive([all, roles], ([{ rows }, persons]) => {
				const withRole = new Set(persons);
				return rows
					.filter(({ person }) => withRole.has(person))
					.map(({ person, subject }) => ({ person, email: subject }));
			}),
		};
	});
	contribute(host, gangwayPlugin.id("email-sign-in"), (self) => {
		self.contribute(SignInProviders, { name: GUEST, title: messages.message("signedInThrough"), routes: {} });
	});
}

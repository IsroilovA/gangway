// The people let in by email: the one owner of the list. Each email has an id of this Pi's own, and Pi makes a person of
// it. Whoever is on it can sign in; what they may do is their roles', which Pi keeps.
//
// The list is read before this object is there at all, and so before anything that needs it: the link to the hub, whose
// requests it is asked about, and the report.

import { randomUUID } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	type FacetHost,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	str,
} from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignInProviders } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Email, GUESTS_MAX } from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import { messages } from "../messages.ts";
import { gangwayPlugin } from "../plugin.ts";
import { Added, Guest, Named, Typed } from "./contract.ts";

/** Server code of this plugin only. It checks no caller. */
export const GuestList = gangwayPlugin.local("guest-list", {
	version: 1,
	params: {},
	members: { guests: arr(Guest), add: method(Typed, Added), remove: method(Named) },
});

/** Under this name Pi knows their identities, with our id as the subject. */
export const GUEST = gangwayPlugin.id("guest");

const Stored = gangwayPlugin.document("guests", {
	schema: obj({ guests: arr(obj({ id: str(), email: str() })) }),
	version: 1,
	persist: true,
	// Small, and rarely changed: a checkpoint each time keeps it a single row.
	checkpointWhen: () => true,
	initial: () => ({ guests: [] }),
});

/** Far more than are on the list: Pi keeps the identities of people who are gone. */
const IDENTITIES_MAX = 100_000;

export function serveGuestList(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(GuestList, (_params, self) => {
		const stored = self.document(Stored);
		const flow = self.get(SignInFlow, {});
		const identities = self.liveQuery(flow.identities.ofProvider, { provider: GUEST }, { first: IDENTITIES_MAX });
		const roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;

		self.contribute(SignInProviders, { name: GUEST, title: messages.message("signedInThrough"), routes: {} });

		let last: Promise<unknown> = Promise.resolve();
		/**
		 * Makes Pi's people the list's. Pi takes the whole list and removes whom it misses, so one runs at a time, each with
		 * the list of its moment: an older list that comes late would undo a newer one. Whoever asked may leave meanwhile.
		 */
		const follow = (): Promise<unknown> => {
			const sync = () =>
				flow.syncPeople(
					{
						source: { plugin: gangwayPlugin.name, provider: GUEST, scope: "people" },
						members: stored.value.guests.map(({ id, email }) => ({ subject: id, name: email })),
					},
					BACKGROUND_CONTEXT,
				);
			last = last.then(sync, sync);
			return last;
		};

		// A stop may have come between the list and Pi's people.
		self.onLive(async (ctx) => {
			await follow().catch((error: unknown) => reportError("gangway: bringing in the people by email", error, ctx));
		});

		return {
			guests: self.derive([stored, identities, roles], ([{ guests }, { rows }, persons]) => {
				const withRole = new Set(persons);
				const entering = new Set(rows.filter(({ person }) => withRole.has(person)).map(({ subject }) => subject));
				return guests.map(({ id, email }) => ({ id, email, enters: entering.has(id) }));
			}),
			add: async ({ email: typed }) => {
				const email = typed.trim().toLowerCase();
				if (!Email(email)) throw cannot("no email", messages.message("badEmail"));
				let subject = "";
				await stored.change(({ guests }) => {
					const there = guests.find((guest) => guest.email === email);
					if (there === undefined && guests.length >= GUESTS_MAX)
						throw cannot("too many people", messages.message("tooManyPeople"));
					subject = there?.id ?? randomUUID();
					if (there === undefined) guests.push({ id: subject, email });
				}, BACKGROUND_CONTEXT);
				await follow();
				const person = await flow.personOf({ provider: GUEST, subject }, BACKGROUND_CONTEXT);
				if (person === null) throw new Error("gangway: Pi made no person");
				return { person };
			},
			remove: async ({ id }) => {
				// From here on they are nobody: to the hub by the next report, and to Pi by `identityOf`.
				await stored.change((draft) => {
					draft.guests = draft.guests.filter((guest) => guest.id !== id);
				}, BACKGROUND_CONTEXT);
				await follow();
				// Pi keeps a person it didn't make for us. Their way in ends all the same.
				await flow.revokeIdentity({ provider: GUEST, subject: id }, BACKGROUND_CONTEXT);
				return null;
			},
		};
	});
}

// Visits: opening a Pi at its own address. Once someone is in (`door/`), everything asked there is carried to the Pi,
// for as long as their visit stands.

import type { IncomingMessage, ServerResponse } from "node:http";
import { isInvite, LEAVE_PATH, type OpenPi, type OpenPis, PIS_PATH, type Principal, signInAt } from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import { type Answer, json, redirect, refusal } from "../../core/answer.ts";
import { Attempts } from "../../core/attempts.ts";
import { noCookie, VISIT } from "../../core/cookies.ts";
import type { Feature, Guarded } from "../../core/feature.ts";
import { write } from "../../core/front-door.ts";
import type { Upgrade } from "../../core/route.ts";
import { mayLeave } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import { visitorOf } from "../../core/visitor.ts";
import type { Door, Visitor } from "../door/door.ts";
import type { Host, Hosts } from "../hosts/hosts.ts";
import { failure } from "../relay/failure.ts";
import { requestHeaders } from "../relay/headers.ts";
import type { Carried, Relay } from "../relay/relay.ts";
import type { SignIn } from "../sign-in/index.ts";
import { mayOpen } from "./rules.ts";

type Parts = {
	readonly settings: Settings;
	readonly hosts: Hosts;
	readonly relay: Relay;
	readonly addressFor: (label: string) => string;
	readonly signIn: Pick<SignIn, "signOut">;
	/** Whether a host lets this email in. */
	readonly isGuestAt: (host: string, email: string) => boolean;
	readonly door: Door;
	/** Pi's own icons and manifest, the same for every Pi: they name none to a stranger. */
	readonly homeScreen: ReadonlyMap<string, Answer>;
};

/** Beside the hub's pages, once they are built: Pi's own icons and manifest. */
export const PI_HOME_SCREEN_FOLDER = "pi";

/** Someone at a Pi. `as`: whom the Pi is told they are. */
type Guest = Visitor & { readonly host: Host; readonly as: Principal };

export function createVisits({ settings, hosts, relay, addressFor, signIn, isGuestAt, door, homeScreen }: Parts) {
	/** The rule, with what it asks about. */
	const may = (person: Person, host: Host, path: string) =>
		mayOpen(person, host, isGuestAt(host.id, person.email), path);
	/** By where they are: each page load takes about ten. */
	const joins = new Attempts({ times: 120, perMs: 60_000 });

	/** The Pis `person` may open, those that are online first. */
	const openTo = (person: Person): readonly OpenPi[] =>
		hosts
			.all()
			.filter((host) => may(person, host, "/") !== undefined)
			.map(({ id, name, label }) => ({ id, name, address: addressFor(label), online: relay.isOnline(id) }))
			.sort((one, other) => Number(other.online) - Number(one.online));

	const guardedOf = (host: Host | undefined): Guarded | undefined =>
		host && {
			mayOpen: (person, path) => may(person, host, path) !== undefined,
			// Pi signs in there whomever the hub names. Its invite page does so itself, once the link is used.
			arriveAt: (to) => (isInvite(to) ? to : signInAt(to)),
		};

	const guestOf = (label: string, visitor: Visitor, { url }: IncomingMessage): Guest | undefined => {
		const host = hosts.byLabel(label);
		const as = host && may(visitor.person, host, url ?? "/");
		return host && as && { ...visitor, host, as };
	};

	const carried = ({ stands, as, person }: Guest, origin: string, request: IncomingMessage): Carried => ({
		opening: {
			principal: as,
			public_origin: origin,
			request: {
				method: request.method ?? "GET",
				path: request.url ?? "/",
				headers: requestHeaders(request.rawHeaders, "pi"),
			},
		},
		// All who only join count as one: strangers can't take a Pi's channels from its people.
		holder: { who: as.kind === "joining" ? "" : person.email, stands },
		framer: settings.hub,
	});

	/**
	 * Pi's own sign-out ends the whole sign-in, and so all visits of this browser. Ending this one alone would let them
	 * straight back in: the hub still knew them.
	 */
	const leave = (visitor: Visitor | undefined, request: IncomingMessage): Answer => {
		if (!mayLeave(request.headers)) return refusal(403, "wrong_page");
		if (visitor !== undefined) signIn.signOut(visitor.person.session);
		return redirect(settings.hub, [noCookie(VISIT)]);
	};

	/** What the hub answers itself at a Pi's address, or whom to carry it for. */
	const entry = (label: string, request: IncomingMessage): Answer | Guest => {
		const { pathname } = new URL(request.url ?? "/", addressFor(label));
		const file = homeScreen.get(pathname);
		if (file !== undefined) return file;
		if (pathname === LEAVE_PATH) return leave(door.visitor(label, request), request);
		const entered = door.enter(label, request, true);
		if (!("status" in entered) && pathname === PIS_PATH)
			return json({ hub: settings.hub, pis: openTo(entered.person) } satisfies OpenPis);
		if ("status" in entered) return entered;
		const guest = guestOf(label, entered, request);
		if (guest === undefined) return refusal(401, "no_visit");
		// They have it all already, and would only use the link up.
		if (guest.as.kind === "owner" && isInvite(pathname)) return redirect("/");
		if (guest.as.kind === "joining" && !joins.take(visitorOf(request, settings), Date.now()))
			return refusal(429, "too_many_attempts");
		return guest;
	};

	const feature: Feature = {
		guarded: (label) => guardedOf(hosts.byLabel(label)),
		site: {
			family: "",
			request: (label: string, request: IncomingMessage, response: ServerResponse) => {
				const found = entry(label, request);
				if ("status" in found) return write(response, found, settings);
				const { host, as } = found;
				// Whoever only joins may be anyone, and hears no name.
				const name = as.kind === "joining" ? "This Pi" : host.name;
				return relay.carry(host.id, carried(found, addressFor(label), request), { request, response }, (why) => {
					write(response, failure(why, name, request, settings.hub), settings);
				});
			},
			upgrade: (label: string, upgrade: Upgrade) => {
				const { request, refuse } = upgrade;
				const origin = addressFor(label);
				const visitor = door.visitor(label, request);
				const guest = visitor && guestOf(label, visitor, request);
				if (guest === undefined || guest.as.kind === "joining") return refuse(401);
				return relay.carrySocket(guest.host.id, carried(guest, origin, request), upgrade);
			},
		},
	};
	return { feature, openTo };
}

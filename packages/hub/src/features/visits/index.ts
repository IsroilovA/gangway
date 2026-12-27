// Visits: opening a Pi at its own address. Once someone is in (`door/`), everything asked there is carried to the Pi,
// for as long as their visit stands.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
	INVITE_PATH,
	LEAVE_PATH,
	type OpenPi,
	type OpenPis,
	PIS_PATH,
	type Principal,
	signInAt,
} from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import { type Answer, json, redirect, refusal } from "../../core/answer.ts";
import { noCookie, VISIT } from "../../core/cookies.ts";
import type { Feature, Guarded } from "../../core/feature.ts";
import { write } from "../../core/front-door.ts";
import type { Upgrade } from "../../core/route.ts";
import { mayLeave } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import type { Door, Visitor } from "../door/door.ts";
import type { Host, Hosts } from "../hosts/hosts.ts";
import { failure } from "../relay/failure.ts";
import { requestHeaders } from "../relay/headers.ts";
import type { Carried, Relay } from "../relay/relay.ts";
import type { SignIn } from "../sign-in/index.ts";
import { invitePage } from "./pages.ts";
import { mayOpen } from "./rules.ts";

type Parts = {
	readonly settings: Settings;
	readonly hosts: Hosts;
	readonly relay: Relay;
	readonly addressFor: (label: string) => string;
	readonly signIn: Pick<SignIn, "signOut">;
	/** What a host calls the guest with this email, if it lets them in. */
	readonly guestAt: (host: string, email: string) => string | undefined;
	readonly door: Door;
};

/**
 * What browsers read to put a Pi on a phone's home screen. They ask without cookies, so it is the hub's, and names no
 * Pi to a stranger.
 */
const MANIFEST = {
	name: "Pi",
	short_name: "Pi",
	start_url: "/",
	scope: "/",
	display: "standalone",
	// Pi's own files.
	icons: ["192", "512"].map((size) => ({
		src: `/icons/icon-${size}.png`,
		sizes: `${size}x${size}`,
		type: "image/png",
	})),
};

/** Someone at a Pi. `as`: whom the Pi is told they are. */
type Guest = Visitor & { readonly host: Host; readonly as: Principal };

export function createVisits({ settings, hosts, relay, addressFor, signIn, guestAt, door }: Parts) {
	/** The rule, with what it asks about. */
	const may = (person: Person, host: Host) => mayOpen(person, host, guestAt(host.id, person.email));

	/** The Pis `person` may open, those that are online first. */
	const openTo = (person: Person): readonly OpenPi[] =>
		hosts
			.all()
			.filter((host) => may(person, host) !== undefined)
			.map(({ id, name, label }) => ({ id, name, address: addressFor(label), online: relay.isOnline(id) }))
			.sort((one, other) => Number(other.online) - Number(one.online));

	const guardedOf = (host: Host | undefined): Guarded | undefined =>
		host && {
			mayOpen: (person) => may(person, host) !== undefined,
			// Pi signs in there whomever the hub names.
			arriveAt: signInAt,
		};

	const guestOf = (label: string, visitor: Visitor): Guest | undefined => {
		const host = hosts.byLabel(label);
		const as = host && may(visitor.person, host);
		return host && as && { ...visitor, host, as };
	};

	const carried = ({ visit, as, person }: Guest, origin: string, request: IncomingMessage): Carried => ({
		opening: {
			principal: as,
			public_origin: origin,
			request: {
				method: request.method ?? "GET",
				path: request.url ?? "/",
				headers: requestHeaders(request.rawHeaders, "pi"),
			},
		},
		holder: { who: person.email, stands: () => door.stands(visit) },
	});

	/**
	 * Pi's own sign-out ends the whole sign-in, and so all visits of this browser. Ending this one alone would let them
	 * straight back in: the hub still knew them.
	 */
	const leave = (visitor: Visitor | undefined, request: IncomingMessage): Answer => {
		if (!mayLeave(request.headers)) return refusal(403, "wrong_page");
		if (visitor !== undefined) signIn.signOut(visitor.visit.session);
		return redirect(settings.hub, [noCookie(VISIT)]);
	};

	/** What the hub answers itself at a Pi's address, or whom to carry it for. */
	const entry = (label: string, request: IncomingMessage): Answer | Guest => {
		const { pathname } = new URL(request.url ?? "/", addressFor(label));
		if (pathname === "/manifest.webmanifest") return json(MANIFEST);
		if (pathname.startsWith(INVITE_PATH)) return invitePage(settings.hub);
		if (pathname === LEAVE_PATH) return leave(door.visitor(label, request), request);
		const entered = door.enter(label, request);
		if (!("status" in entered) && pathname === PIS_PATH)
			return json({ hub: settings.hub, pis: openTo(entered.person) } satisfies OpenPis);
		return "status" in entered ? entered : (guestOf(label, entered) ?? refusal(401, "no_visit"));
	};

	const feature: Feature = {
		guarded: (label) => guardedOf(hosts.byLabel(label)),
		site: {
			family: "",
			request: (label: string, request: IncomingMessage, response: ServerResponse) => {
				const found = entry(label, request);
				if ("status" in found) return write(response, found, settings);
				const { host } = found;
				return relay.carry(host.id, carried(found, addressFor(label), request), { request, response }, (why) => {
					write(response, failure(why, host.name, request, settings.hub), settings);
				});
			},
			upgrade: (label: string, upgrade: Upgrade) => {
				const { request, refuse } = upgrade;
				const origin = addressFor(label);
				const visitor = door.visitor(label, request);
				const guest = visitor && guestOf(label, visitor);
				if (guest === undefined) return refuse(401);
				return relay.carrySocket(guest.host.id, carried(guest, origin, request), upgrade);
			},
		},
	};
	return { feature, openTo };
}

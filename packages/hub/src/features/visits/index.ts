// Visits: opening a Pi at its own address. Once someone is in (`door/`), everything asked there is carried to the Pi,
// for as long as their visit stands. A plugin's webhooks there are for those who can't sign in.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
	INVITE_PATH,
	inviteAt,
	isInvite,
	LEAVE_PATH,
	type OpenPi,
	type OpenPis,
	PIS_PATH,
	type Principal,
	signInAt,
	type Who,
} from "@gangway/protocol";
import type { Someone } from "../../core/access.ts";
import { type Answer, json, redirect, refusal, withCookies } from "../../core/answer.ts";
import { Attempts } from "../../core/attempts.ts";
import type { Guarded, Site } from "../../core/feature.ts";
import { addressOf } from "../../core/places.ts";
import type { Upgrade } from "../../core/route.ts";
import { loadsInto } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import { visitorOf } from "../../core/visitor.ts";
import { write } from "../../core/write.ts";
import type { Door, Visitor } from "../door/door.ts";
import type { Host, Hosts } from "../hosts/hosts.ts";
import { failure } from "../relay/failure.ts";
import { requestHead } from "../relay/headers.ts";
import { holderOf, isStranger } from "../relay/link.ts";
import type { Carried, Relay } from "../relay/relay.ts";
import { onceOver } from "./exchange.ts";
import { mayCall, mayOpen } from "./rules.ts";

type Parts = {
	readonly settings: Settings;
	readonly hosts: Hosts;
	readonly relay: Relay;
	/** Whether a host lets them in. */
	readonly isGuestAt: (host: string, who: Who) => boolean;
	readonly door: Door;
	/** Pi's own icons and manifest, the same for every Pi: they name none to a stranger. */
	readonly homeScreen: ReadonlyMap<string, Answer>;
};

/** Beside the hub's pages, once they are built: Pi's own icons and manifest. */
export const PI_HOME_SCREEN_FOLDER = "pi";

/** How long one request of a stranger may take, from its first byte to its last. Pi's answer to a used link waits for our report, half as long. */
const STRANGER_MS = 30_000;

/** How many calls of webhooks one address may have open: a quarter of what all of them may, so it can't hold up the others. */
const CALLS_OPEN_MAX = 32;

/** Someone at a Pi. `as`: whom the Pi is told they are. */
type Guest = Pick<Visitor, "stands"> & { readonly host: Host; readonly as: Principal };

export function createVisits({ settings, hosts, relay, isGuestAt, door, homeScreen }: Parts) {
	/** The rule, with what it asks about. */
	const may = (someone: Someone, host: Host, path: string) =>
		mayOpen(someone, host, isGuestAt(host.id, someone.who), path);
	/** By where they are. Joining takes seven, and one address never gets as many at once as all who join may have open. */
	const joins = new Attempts({ times: 60, perMs: 60_000 });
	/** By where they are too. A house full of devices is one address. */
	const calls = new Attempts({ times: 300, perMs: 60_000 });
	/** How many each address has open now. */
	const callsOpen = new Map<string, number>();

	/** Counts a call of `from` until all of it is over, however it ends. `false`: they have too many. */
	const holdsCall = (from: string, response: ServerResponse): boolean => {
		const open = callsOpen.get(from) ?? 0;
		if (open >= CALLS_OPEN_MAX) return false;
		callsOpen.set(from, open + 1);
		onceOver(response, () => {
			const left = (callsOpen.get(from) ?? 0) - 1;
			if (left > 0) callsOpen.set(from, left);
			else callsOpen.delete(from);
		});
		return true;
	};

	/** The Pis someone may open, those that are online first. */
	const openTo = (someone: Someone): readonly OpenPi[] =>
		hosts
			.all()
			.filter((host) => may(someone, host, "/") !== undefined)
			.map(({ id, name, label }) => ({ id, name, address: addressOf(settings, label), online: relay.isOnline(id) }))
			.sort((one, other) => Number(other.online) - Number(one.online));

	const guardedOf = (host: Host | undefined): Guarded | undefined =>
		host && {
			mayOpen: (someone, path) => may(someone, host, path) !== undefined,
			// Pi signs in there whomever the hub names. Its invite page does so itself, once the link is used.
			arriveAt: (to, by) => (!isInvite(to) ? signInAt(to) : by === "email" ? to : inviteAt(to)),
		};

	const guestOf = (label: string, visitor: Visitor, { url }: IncomingMessage): Guest | undefined => {
		const host = hosts.byLabel(label);
		const as = host && may(visitor, host, url ?? "/");
		return host && as && { stands: visitor.stands, host, as };
	};

	/** For a request that nobody's visit let in: whether it is carried all the same. */
	const callerOf = (label: string, request: IncomingMessage, response: ServerResponse): Answer | Guest | undefined => {
		const host = hosts.byLabel(label);
		const as = host && mayCall(request, host, addressOf(settings, label));
		if (host === undefined || as === undefined) return undefined;
		const from = visitorOf(request, settings);
		if (!calls.take(from, Date.now()) || !holdsCall(from, response)) return refusal(429, "too_many_attempts");
		return { host, as, stands: () => true };
	};

	const carried = ({ stands, as }: Guest, origin: string, request: IncomingMessage): Carried => ({
		opening: {
			principal: as,
			public_origin: origin,
			request: requestHead(request, "pi"),
		},
		holder: holderOf(as, stands),
		framer: settings.hub,
	});

	/** What the hub answers itself at a Pi's address, or whom to carry it for. */
	const entry = (label: string, request: IncomingMessage, response: ServerResponse): Answer | Guest => {
		const { pathname } = new URL(request.url ?? "/", addressOf(settings, label));
		const file = homeScreen.get(pathname);
		if (file !== undefined) return file;
		if (pathname === LEAVE_PATH) return door.leave(label, request);
		const entered = door.enter(label, request, true);
		if ("status" in entered) return callerOf(label, request, response) ?? entered;
		if (pathname === PIS_PATH) {
			const hub = entered.who.by === "email" ? { hub: settings.hub } : {};
			return withCookies(json({ ...hub, pis: openTo(entered) } satisfies OpenPis), entered.cookies);
		}
		const guest = guestOf(label, entered, request);
		if (guest === undefined) return refusal(401, "no_visit");
		// They have it all already, and would only use the link up.
		if (guest.as.kind === "owner" && isInvite(pathname)) return redirect("/");
		if (guest.as.kind === "joining") {
			// A link itself: how to join is theirs to choose, each time. The page behind that choice has the bare address.
			const loads = loadsInto(request) !== undefined;
			if (entered.who.by === "admission" && loads && pathname !== INVITE_PATH) return door.toHub(label, request);
			if (!joins.take(visitorOf(request, settings), Date.now())) return refusal(429, "too_many_attempts");
		}
		return guest;
	};

	const site: Site = {
		has: (label) => hosts.byLabel(label) !== undefined,
		guarded: (label) => guardedOf(hosts.byLabel(label)),
		request: (label: string, request: IncomingMessage, response: ServerResponse) => {
			const found = entry(label, request, response);
			if ("status" in found) return write(response, found, settings);
			const { host, as } = found;
			if (isStranger(as)) {
				// Whatever it is doing: they share few channels, and anyone could hold them.
				const patience = setTimeout(() => request.socket.destroy(), STRANGER_MS);
				onceOver(response, () => clearTimeout(patience));
			}
			// A stranger hears no name.
			const name = isStranger(as) ? "This Pi" : host.name;
			const atHub = as.kind === "owner" || (as.kind !== "nobody" && as.who.by === "email");
			return relay.carry(
				host.id,
				carried(found, addressOf(settings, label), request),
				{ request, response },
				(why) => {
					write(response, failure(why, { name, atHub }, request, settings.hub), settings);
				},
			);
		},
		upgrade: (label: string, upgrade: Upgrade) => {
			const { request, refuse } = upgrade;
			const origin = addressOf(settings, label);
			const visitor = door.visitor(label, request);
			const guest = visitor && guestOf(label, visitor, request);
			if (guest === undefined || guest.as.kind === "joining") return refuse(401);
			return relay.carrySocket(guest.host.id, carried(guest, origin, request), upgrade);
		},
	};
	return { site, openTo };
}

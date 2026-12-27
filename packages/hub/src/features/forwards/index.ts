// Dev servers at addresses of their own: what listens on a port of a Pi's computer or of a machine. The host knows which
// there are and answers for the others too. They are the owner's alone, who comes in as at a Pi (`door/`).
//
// A dev server's page is anyone's code at an address that browsers take for a relative of the hub and the Pis. It reaches
// neither: those answer only their own pages (`core/sender.ts`). No other page reaches it either, and it never sees the
// cookie that lets its owner in.

import type { IncomingMessage } from "node:http";
import { FORWARD_FAMILY, forwardIn } from "@gangway/protocol";
import { refusal } from "../../core/answer.ts";
import type { Feature, Guarded } from "../../core/feature.ts";
import { write } from "../../core/front-door.ts";
import { addressOf } from "../../core/places.ts";
import type { Settings } from "../../core/settings.ts";
import type { Door, Visitor } from "../door/door.ts";
import type { Host, Hosts } from "../hosts/hosts.ts";
import { failure } from "../relay/failure.ts";
import { requestHeaders } from "../relay/headers.ts";
import type { Carried, Relay } from "../relay/relay.ts";

type Parts = {
	readonly settings: Settings;
	readonly hosts: Hosts;
	readonly relay: Relay;
	readonly door: Door;
};

type Forward = { readonly host: Host; readonly forward: string };

export function createForwards({ settings, hosts, relay, door }: Parts): Feature {
	const byLabel = (label: string): Forward | undefined => {
		const named = forwardIn(label);
		const host = named && hosts.byLabel(named.host);
		return host && { host, forward: named.forward };
	};
	const guardedOf = (found: Forward | undefined): Guarded | undefined =>
		found && { mayOpen: ({ owner }) => owner, arriveAt: (to) => to };

	const carried = (
		{ visit, person }: Visitor,
		{ forward }: Forward,
		origin: string,
		request: IncomingMessage,
	): Carried => ({
		opening: {
			principal: { kind: "owner" },
			forward,
			public_origin: origin,
			request: {
				method: request.method ?? "GET",
				path: request.url ?? "/",
				headers: requestHeaders(request.rawHeaders, "program"),
			},
		},
		holder: { who: person.email, stands: () => door.stands(visit) },
	});

	return {
		guarded: (label) => guardedOf(byLabel(label)),
		site: {
			family: FORWARD_FAMILY,
			request: (label, request, response) => {
				// It would see every page load here, and so the ticket in it, which it could pass on (`door/`).
				if (request.headers["service-worker"] !== undefined)
					return write(response, refusal(404, "not_found"), settings);
				const entered = door.enter(label, request);
				if ("status" in entered) return write(response, entered, settings);
				const found = byLabel(label);
				// The door let them in, so it is there.
				if (found === undefined) return;
				const origin = addressOf(settings, label);
				return relay.carry(found.host.id, carried(entered, found, origin, request), { request, response }, (why) =>
					write(response, failure(why, found.host.name, request, settings.hub), settings),
				);
			},
			upgrade: (label, upgrade) => {
				const { request, refuse } = upgrade;
				const origin = addressOf(settings, label);
				const visitor = door.visitor(label, request);
				const found = byLabel(label);
				if (visitor === undefined || found === undefined) return refuse(401);
				return relay.carrySocket(found.host.id, carried(visitor, found, origin, request), upgrade);
			},
		},
	};
}

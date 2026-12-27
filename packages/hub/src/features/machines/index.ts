// Machines: computers without a Pi, which the owner's Pis work on. Each runs Pi's own `pi-env`, whose link the relay takes
// as it takes a Pi's. Here is what only they need: how one is added, what pi-env asks for, and a Pi's way to them.
//
// Whoever can open a channel to one can do everything on it. That is this hub, and any Pi of the owner's.

import { CLOSE, HostId, MACHINES_MAX, machinePath, NAME_MAX } from "@gangway/protocol";
import { type Answer, json, refusal } from "../../core/answer.ts";
import type { Feature } from "../../core/feature.ts";
import { plainAddress } from "../../core/places.ts";
import { hashOf, newSecret } from "../../core/random.ts";
import { route, socketRoute } from "../../core/route.ts";
import type { Settings } from "../../core/settings.ts";
import type { Host, Hosts } from "../hosts/hosts.ts";
import { oneLine } from "../hosts/index.ts";
import type { Relay } from "../relay/relay.ts";
import { Codes } from "./codes.ts";
import type { Command, Computer } from "./contract.ts";
import { ENROLLMENT, RevokeForm, refused, TokenForm, tokens } from "./oauth.ts";
import { commandFor, isForTrying, PI_ENV_PATH, programsIn, SCRIPT_PATH, scriptFor } from "./script.ts";

type Parts = {
	readonly settings: Settings;
	readonly hosts: Hosts;
	/** Removes a host with all that is open to it. */
	readonly remove: (host: string) => boolean;
	readonly addressFor: (label: string) => string;
	readonly relay: Relay;
	/** The folder with pi-env for each system. */
	readonly programs: string;
};

const TRIES = { times: 30, perMs: 60_000 };

export function createMachines({ settings, hosts, remove, addressFor, relay, programs }: Parts) {
	const codes = new Codes();
	const piEnv = programsIn(programs);
	const gateway = plainAddress(settings);
	const machine = (id: string): Host | undefined => {
		const host = hosts.byId(id);
		return host?.kind === "machine" ? host : undefined;
	};
	const bySecret = (secret: string): Host | undefined => {
		const host = hosts.bySecret(secret);
		return host?.kind === "machine" ? host : undefined;
	};
	const listed = (): Computer[] =>
		hosts.ofKind("machine").map(({ id, name }) => ({ id, name, online: relay.isOnline(id) }));

	/** Tells every Pi that is here which computers there are, or only the one that came: `host`, if it is one. */
	const tell = (host?: string): void => {
		const machines = hosts.ofKind("machine").map(({ id, name }) => ({ id, name }));
		for (const { id } of hosts.ofKind("pi"))
			if (host === undefined || host === id) relay.tell(id, { version: 2, type: "machines", machines });
	};

	/**
	 * Adds the computer that has the code. One that is here already stays the same one, by the id it was given: the owner
	 * ran the command there again.
	 */
	const enroll = ({ code = "", server_id: id, name = "" }: TokenForm, now: number): Answer => {
		if (!HostId(id)) return refused("invalid_grant");
		if (hosts.byId(id)?.kind === "pi") return refused("server_id_claimed");
		const known = machine(id);
		if (known === undefined && hosts.ofKind("machine").length >= MACHINES_MAX) return refused("invalid_grant");
		if (!codes.use(code, now)) return refused("invalid_grant");
		const secret = newSecret();
		if (known !== undefined) {
			hosts.renew(id, hashOf(secret));
			// Whoever is connected with the old one.
			relay.disconnect(id, CLOSE.refused, "Added again");
			return tokens({ id, secret, address: addressFor(known.label) });
		}
		const called = oneLine(name).slice(0, NAME_MAX).trim() || "Computer";
		const { label } = hosts.add({ id, kind: "machine", name: called, secretHash: hashOf(secret) }, now);
		return tokens({ id, secret, address: addressFor(label) });
	};

	const feature: Feature = {
		pages: [{ path: "/computers", access: "owner" }],
		routes: [
			route({
				method: "GET",
				path: "/api/computers",
				access: "owner",
				watched: true,
				handle: () => json(listed().sort((one, other) => Number(other.online) - Number(one.online))),
			}),
			route({
				method: "POST",
				path: "/api/computers/command",
				access: "owner",
				handle: () => {
					const { code, until } = codes.give(Date.now());
					return json({
						command: commandFor(gateway, code),
						until,
						trying: isForTrying(gateway),
					} satisfies Command);
				},
			}),
			route({
				method: "GET",
				path: SCRIPT_PATH,
				access: "public",
				handle: () => ({
					status: 200,
					headers: [
						["content-type", "text/plain; charset=utf-8"],
						["cache-control", "no-store"],
					],
					body: scriptFor(gateway),
				}),
			}),
			route({
				method: "GET",
				path: PI_ENV_PATH,
				access: "public",
				limit: { times: 10, perMs: 60_000 },
				handle: ({ params }) => {
					const body = piEnv.get(params.system);
					if (body === undefined) return refusal(404, "not_found");
					return { status: 200, headers: [["content-type", "application/octet-stream"]], body };
				},
			}),
			route({
				method: "POST",
				path: "/v1/oauth/token",
				access: "public",
				limit: TRIES,
				encoding: "form",
				body: TokenForm,
				handle: ({ body }) => {
					if (body.grant_type === ENROLLMENT) return enroll(body, Date.now());
					if (body.grant_type !== "refresh_token") return refused("unsupported_grant_type");
					const secret = body.refresh_token ?? "";
					const host = bySecret(secret);
					if (host === undefined) return refused("invalid_grant");
					return tokens({ id: host.id, secret, address: addressFor(host.label) });
				},
			}),
			// `pi-env uninstall`, there. The answer is the same whether or not there was such a token (RFC 7009).
			route({
				method: "POST",
				path: "/v1/oauth/revoke",
				access: "public",
				limit: TRIES,
				encoding: "form",
				body: RevokeForm,
				handle: ({ body }) => {
					const host = bySecret(body.token);
					if (host !== undefined) remove(host.id);
					return json({});
				},
			}),
		],
		sockets: [
			// A Pi's session with a machine's pi-env. It lasts as long as both are here.
			socketRoute({
				path: machinePath(":host", ":machine"),
				access: "pi",
				handle: ({ host, params }, upgrade) => {
					if (machine(params.machine) === undefined) return upgrade.refuse(404);
					const stands = () => hosts.byId(host) !== undefined && machine(params.machine) !== undefined;
					const opening = { principal: { kind: "owner" } } as const;
					return relay.carrySocket(params.machine, { opening, holder: { who: host, stands } }, upgrade);
				},
			}),
		],
	};
	return { feature, tell };
}

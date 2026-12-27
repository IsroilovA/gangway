// Hosts: which Pis are connected, how one is added and removed. A Pi asks with the hash of a secret it made, and the
// owner approves the code it shows. From then on that secret is this one host's, and nothing else.

import type { IncomingHttpHeaders } from "node:http";
import {
	hostPath,
	MY_PAIRING_PATH,
	NAME_MAX,
	object,
	PAIRINGS_PATH,
	PairingRequest,
	type PairingStarted,
	type PairingState,
	text,
} from "@gangway/protocol";
import { done, json, refusal } from "../../core/answer.ts";
import type { Database } from "../../core/database.ts";
import type { Feature } from "../../core/feature.ts";
import { addressOf } from "../../core/places.ts";
import { hashOf } from "../../core/random.ts";
import { route } from "../../core/route.ts";
import type { Settings } from "../../core/settings.ts";
import type { Waiting } from "./contract.ts";
import { HOST_TABLES, Hosts } from "./hosts.ts";
import { PAIRING_MS, Pairings } from "./pairings.ts";

type Parts = {
	readonly settings: Settings;
	readonly database: Database;
	/** A host is gone: what is open to it has to close. */
	readonly onRemoved: (host: string) => void;
	/** The list of hosts is another one. */
	readonly onChanged: () => void;
};

const Naming = object({ name: text({ min: 1, max: NAME_MAX }) });
const Code = object({ code: text({ min: 1, max: 40 }) });

/** Few enough that a code can't be guessed in the minutes it lasts. */
const CODE_TRIES = { times: 10, perMs: 60_000 };

export function createHosts({ settings, database, onRemoved, onChanged }: Parts) {
	const ownLabel = new URL(settings.hub).hostname.split(".")[0] ?? "";
	const hosts = new Hosts(database, [ownLabel], onChanged);
	const pairings = new Pairings();
	const addressFor = (label: string): string => addressOf(settings, label);
	const remove = (id: string): boolean => {
		const removed = hosts.remove(id);
		if (removed) onRemoved(id);
		return removed;
	};

	const feature: Feature = {
		tables: HOST_TABLES,
		pages: [{ path: "/connect", access: "owner" }],
		routes: [
			route({
				method: "POST",
				path: PAIRINGS_PATH,
				access: "public",
				limit: { times: 5, perMs: 60_000 },
				body: PairingRequest,
				handle: ({ body }) => {
					const name = oneLine(body.name);
					const code = name === "" ? undefined : pairings.start(name, body.secret_hash, Date.now());
					if (code === undefined) return refusal(429, "too_many_attempts");
					return json({ code, expires_in_seconds: PAIRING_MS / 1000 } satisfies PairingStarted, 201);
				},
			}),
			// Public, since the asker is no host yet. It learns only about the secret it already has.
			route({
				method: "GET",
				path: MY_PAIRING_PATH,
				access: "public",
				// A Pi asks twelve times. Several may be behind one address.
				limit: { times: 60, perMs: 60_000 },
				handle: ({ headers }) => {
					const secret = bearerOf(headers);
					const host = secret === undefined ? undefined : hosts.bySecret(secret);
					if (host !== undefined)
						return json({
							status: "connected",
							host: host.id,
							address: addressFor(host.label),
						} satisfies PairingState);
					if (secret === undefined || !pairings.isWaiting(hashOf(secret), Date.now()))
						return refusal(404, "not_found");
					return json({ status: "waiting" } satisfies PairingState);
				},
			}),
			route({
				method: "DELETE",
				path: MY_PAIRING_PATH,
				access: "public",
				limit: { times: 20, perMs: 60_000 },
				handle: ({ headers }) => {
					const secret = bearerOf(headers);
					if (secret !== undefined) pairings.giveUp(hashOf(secret));
					return done;
				},
			}),
			route({
				method: "POST",
				path: "/api/pairings/find",
				access: "owner",
				limit: CODE_TRIES,
				body: Code,
				handle: ({ body }) => {
					const found = pairings.find(body.code, Date.now());
					if (found === undefined) return refusal(404, "no_such_code");
					return json({
						code: found.code,
						name: found.name,
						address: addressFor(hosts.labelFor(found.name)),
					} satisfies Waiting);
				},
			}),
			route({
				method: "POST",
				path: "/api/pairings/approve",
				access: "owner",
				limit: CODE_TRIES,
				body: Code,
				handle: ({ body }) => {
					const now = Date.now();
					const found = pairings.take(body.code, now);
					if (found === undefined) return refusal(404, "no_such_code");
					hosts.add({ kind: "pi", name: found.name, secretHash: found.secretHash }, now);
					return done;
				},
			}),
			route({
				method: "PUT",
				path: "/api/hosts/:id",
				access: "owner",
				body: Naming,
				handle: ({ params, body }) => {
					const name = oneLine(body.name);
					if (name === "") return refusal(400, "bad_request");
					return hosts.rename(params.id, name) ? done : refusal(404, "not_found");
				},
			}),
			route({
				method: "DELETE",
				path: "/api/hosts/:id",
				access: "owner",
				handle: ({ params }) => (remove(params.id) ? done : refusal(404, "not_found")),
			}),
			// A Pi that disconnects: it can take back its own place here, and no other's.
			route({
				method: "DELETE",
				path: hostPath(":host"),
				access: "host",
				handle: ({ host }) => {
					remove(host);
					return done;
				},
			}),
		],
	};
	return { feature, hosts, addressFor, remove };
}

function bearerOf(headers: IncomingHttpHeaders): string | undefined {
	return /^Bearer ([\w-]{43})$/.exec(headers.authorization ?? "")?.[1];
}

/** A name as one line without anything invisible: the owner decides by it. */
export const oneLine = (name: string): string => name.replace(/[\p{C}\s]+/gu, " ").trim();

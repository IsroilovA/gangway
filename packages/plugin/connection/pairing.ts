// Asking a hub to connect this Pi. The secret is made here and the hub gets its hash, so it is never sent to us. Then
// the hub is asked every few seconds whether the owner approved.

import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { MY_PAIRING_PATH, PAIRINGS_PATH, PairingStarted, PairingState } from "../../protocol/index.ts";
import { askHub, nothing } from "./hub-api.ts";

/** As OAuth's device flow has it by default (RFC 8628). */
const ASK_MS = 5_000;

export type Pairing = {
	readonly hub: string;
	readonly secret: string;
	readonly code: string;
	/** When the code runs out. */
	readonly until: number;
};

export async function startPairing(
	hub: string,
	name: string,
	signal?: AbortSignal,
): Promise<Pairing | "unreachable" | "no-hub" | "too-many"> {
	const secret = randomBytes(32).toString("base64url");
	const answer = await askHub(
		hub,
		{
			method: "POST",
			path: PAIRINGS_PATH,
			body: { name, secret_hash: createHash("sha256").update(secret).digest("hex") },
			answers: PairingStarted,
		},
		signal,
	);
	if (answer.kind === "unreachable") return "unreachable";
	if (answer.kind === "refused") return answer.status === 429 ? "too-many" : "no-hub";
	const until = Date.now() + answer.value.expires_in_seconds * 1000;
	return { hub, secret, code: answer.value.code, until };
}

/** Gives a pairing up, so that nobody approves a Pi that doesn't come. A hub that isn't reached forgets it by itself. */
export async function giveUp({ hub, secret }: Pairing): Promise<void> {
	await askHub(hub, { method: "DELETE", path: MY_PAIRING_PATH, secret, answers: nothing });
}

/** Waits for the owner. `undefined`: the code ran out, or `signal` aborted. A hub that is away meanwhile is waited for. */
export async function approved(
	{ hub, secret, until }: Pairing,
	signal: AbortSignal,
): Promise<{ readonly host: string; readonly address: string } | undefined> {
	while (!signal.aborted && Date.now() < until) {
		await sleep(ASK_MS, undefined, { signal }).catch(() => {});
		const answer = await askHub(hub, { method: "GET", path: MY_PAIRING_PATH, secret, answers: PairingState }, signal);
		if (answer.kind === "answer" && answer.value.status === "connected") return answer.value;
		if (answer.kind === "refused" && answer.status === 404) return undefined;
	}
	return undefined;
}

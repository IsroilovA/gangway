// How a Pi asks a hub to connect it. The Pi makes its own secret and tells the hub only the hash, so the secret is never
// sent back to it, and asking again how it stands costs nothing. Its owner approves it at the hub, by the code.

import { type Checked, either, object, one, text, whole } from "./check.ts";

export const PAIRINGS_PATH = "/v1/pairings";

/** With the secret as bearer. `GET`: how does my pairing stand? `DELETE`: it is given up. */
export const MY_PAIRING_PATH = "/v1/pairings/mine";

/** `DELETE`, with a host's secret as bearer: the hub forgets this host. */
export const hostPath = <H extends string>(host: H) => `/v1/servers/${host}` as const;

/** A page of the hub where the owner approves the code. */
export const approvalPath = (code: string): string => `/connect?${new URLSearchParams({ code })}`;

/** The most characters in a host's name. */
export const NAME_MAX = 60;

export const PairingRequest = object({
	/** What its owner calls this Pi. Shown at the hub, so that they see what they approve. */
	name: text({ min: 1, max: NAME_MAX }),
	/** SHA-256 of the secret, in hex. */
	secret_hash: text({ max: 64, pattern: /^[0-9a-f]{64}$/ }),
});
export type PairingRequest = Checked<typeof PairingRequest>;

export const PairingStarted = object({
	code: text({ min: 4, max: 20, pattern: /^[A-Z0-9-]+$/ }),
	expires_in_seconds: whole({ min: 1, max: 3600 }),
});
export type PairingStarted = Checked<typeof PairingStarted>;

export const PairingState = either(
	object({ status: one("waiting") }),
	object({
		status: one("connected"),
		host: text({ min: 1, max: 64, pattern: /^[0-9a-f-]+$/ }),
		/** The host's own address at the hub: an origin. */
		address: text({ min: 1, max: 300 }),
	}),
);
export type PairingState = Checked<typeof PairingState>;

// Who may sign in: whoever proves an email. What they may open is another question, asked each time. The rules alone:
// `auth.ts` asks them at each sign-in.

import type { Provider } from "../../core/settings.ts";
import type { Refused } from "./contract.ts";

/** What a provider says about someone. */
export type Claims = {
	readonly email?: unknown;
	readonly email_verified?: unknown;
	/** Google: the company whose accounts it manages. */
	readonly hd?: unknown;
};

/**
 * Whether `provider` proves that this person has this email. Silence proves it only at
 * Cloudflare Access, and "no" never does. Google verified a foreign address only once, and it may have a new owner since: there
 * only its own addresses and those of a company it manages count.
 */
export function provesEmail(provider: Provider["kind"], claims: Claims): boolean {
	const { email, email_verified: verified, hd } = claims;
	// The Kelvin sign: the one foreign letter that is a plain one in lower case, a "k".
	if (typeof email === "string" && email.includes("\u212a")) return false;
	const said = verified === true || verified === "true";
	if (provider === "cloudflare") return said || verified === undefined;
	if (provider === "oidc") return said;
	const googles = typeof email === "string" && email.toLowerCase().endsWith("@gmail.com");
	return said && (googles || (typeof hd === "string" && hd !== ""));
}

/** Someone about to be signed in. */
export type Arrival = {
	/** `link`: the owner's one-time link. */
	readonly by: "provider" | "link" | "other";
	readonly email: string | undefined;
	readonly verified: boolean;
	/** The email of the account they would enter, when they have one. A provider finds it by its own id for them. */
	readonly stored: string | undefined;
};

/** Why `arrival` may not sign in, or `undefined`. */
export function refusalOf(arrival: Arrival, owner: string): Refused | undefined {
	const email = arrival.email?.toLowerCase();
	if (arrival.by === "link") return email === owner ? undefined : "failed";
	if (arrival.by === "other") return "failed";
	if (email === undefined || !arrival.verified) return "email_not_verified";
	return arrival.stored === undefined || arrival.stored === email ? undefined : "email_changed";
}

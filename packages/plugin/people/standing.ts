// Since when people are signed in at the hub, as this Pi's clock has it.

import { EpochMs, epochNow, epochPlus, map, obj, type Static } from "@earendil-works/pi-roam/v1";
import type { SignInsTold } from "../../protocol/index.ts";

/** What this Pi gave them before belongs to no sign-in that still stands there. The guests by email. */
export const Standing = obj({ owner: EpochMs, guests: map(EpochMs) });
export type Standing = Static<typeof Standing>;

/**
 * Longer than the hub's word is on its way, so that nobody who just signed in is thrown out. No more than that: whoever has
 * a lost device may sign in again soon after it did.
 */
const LATE_MS = 10_000;

/** `told`: just now. */
export function standingOf({ owner, guests }: SignInsTold): Standing {
	const now = epochNow();
	// Whoever has none signs in later than this.
	const from = ({ ago }: { readonly ago?: number | undefined }) =>
		ago === undefined ? now : epochPlus(now, -ago - LATE_MS);
	return { owner: from(owner), guests: Object.fromEntries(guests.map((guest) => [guest.email, from(guest)])) };
}

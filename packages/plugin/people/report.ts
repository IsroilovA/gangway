// Telling the hub who may enter this Pi: the whole list at each connect and each change, one report after the other.

import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT, until, type Watchable, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { GuestReport } from "../../protocol/index.ts";

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/** As a report, in the shape Pi watches values in. */
export type Told = { guests: { id: string; email: string }[] };

/**
 * Tells what `due` says until `signal` aborts. `null`: the hub isn't there, and is told anew once it is. A report the
 * hub didn't take is tried again: it may be what puts someone out.
 *
 * `tell`: whether the hub took it. `failed`: told once for each time it stops doing so.
 */
export async function keepReported(
	due: Watchable<Told | null>,
	tell: (report: GuestReport) => Promise<boolean>,
	failed: () => void,
	signal: AbortSignal,
): Promise<void> {
	let wait = RETRY_MIN_MS;
	while (!signal.aborted) {
		const now = due.value;
		const took = now === null || (await tell(now));
		if (signal.aborted) return;
		if (took) wait = RETRY_MIN_MS;
		else if (wait === RETRY_MIN_MS) failed();
		const stop = new AbortController();
		const waiting = AbortSignal.any([signal, stop.signal]);
		const changed = until(due, (value) => value !== now, withAbortSignal(waiting, BACKGROUND_CONTEXT));
		await Promise.race(took ? [changed] : [changed, sleep(wait, undefined, { signal: waiting })]).catch(() => {});
		stop.abort();
		// Whichever of the two is given up.
		await changed.catch(() => {});
		if (!took) wait = Math.min(wait * 2, RETRY_MAX_MS);
	}
}

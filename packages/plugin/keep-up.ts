// Doing what a value asks for whenever it is another one, and again until that worked: telling the hub who may enter
// this Pi, and giving Pi the hub's computers as machines.

import { type Context, sleep, until, type Watchable, withAbortSignal } from "@earendil-works/pi-roam/v1";

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/**
 * Does `act` with what `due` says until `context` ends, one after the other. `null`: there is nothing to do now. What
 * fails is tried again, ever less often, and `failed` is told once for each time it begins to.
 */
export async function keepUp<T>(
	due: Watchable<T | null>,
	act: (now: T) => Promise<void>,
	failed: (error: unknown) => void,
	context: Context,
): Promise<void> {
	let wait = RETRY_MIN_MS;
	while (!context.abortSignal?.aborted) {
		const now = due.value;
		let worked = true;
		try {
			if (now !== null) await act(now);
		} catch (error) {
			if (context.abortSignal?.aborted) return;
			worked = false;
			if (wait === RETRY_MIN_MS) failed(error);
		}
		const stop = new AbortController();
		const waiting = withAbortSignal(stop.signal, context);
		const changed = until(due, (value) => value !== now, waiting);
		await Promise.race(worked ? [changed] : [changed, sleep(wait, waiting)]).catch(() => {});
		stop.abort();
		// Whichever of the two is given up.
		await changed.catch(() => {});
		wait = worked ? RETRY_MIN_MS : Math.min(wait * 2, RETRY_MAX_MS);
	}
}

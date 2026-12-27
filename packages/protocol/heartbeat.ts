// When a silent link counts as lost. Both ends judge by the wall clock, so a computer that slept finds its link stale
// at its first look after waking, instead of waiting for a connection nobody holds any more.

/** How often each end looks. */
export const BEAT_MS = 5_000;
const PING_AFTER_MS = 10_000;
/** Two pings without a word. Whoever has a page open waits this long after the network changed under the link. */
const LOST_AFTER_MS = 30_000;

/** One end's view of the other. */
export class Heartbeat {
	#heard: number;
	#pinged = 0;

	constructor(now: number) {
		this.#heard = now;
	}

	heard(now: number): void {
		this.#heard = now;
	}

	/** What to do at `now`. `ping` counts as done. */
	look(now: number): "wait" | "ping" | "lost" {
		// A clock that was set back would else hide the silence until it caught up.
		this.#heard = Math.min(this.#heard, now);
		this.#pinged = Math.min(this.#pinged, now);
		if (now - this.#heard >= LOST_AFTER_MS) return "lost";
		if (now - Math.max(this.#heard, this.#pinged) < PING_AFTER_MS) return "wait";
		this.#pinged = now;
		return "ping";
	}
}

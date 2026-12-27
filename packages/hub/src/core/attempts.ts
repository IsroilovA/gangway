// How often something may be tried, by whom. In memory: a restart forgives everyone.

export type Limit = { readonly times: number; readonly perMs: number };

/** Beyond this many at once, all others share one count: a flood of addresses costs no memory. */
const KEYS_MAX = 10_000;
const OTHERS = "";

export class Attempts {
	readonly #limit: Limit;
	readonly #seen = new Map<string, { count: number; readonly until: number }>();

	constructor(limit: Limit) {
		this.#limit = limit;
	}

	/** Counts an attempt of `key` and answers whether it may go on. */
	take(key: string, now: number): boolean {
		this.forget(now);
		const counted = this.#seen.has(key) || this.#seen.size < KEYS_MAX ? key : OTHERS;
		const entry = this.#seen.get(counted) ?? { count: 0, until: now + this.#limit.perMs };
		this.#seen.set(counted, entry);
		entry.count++;
		return entry.count <= this.#limit.times;
	}

	/** Entries are in the order they end. */
	forget(now: number): void {
		for (const [key, { until }] of this.#seen) {
			if (until > now) return;
			this.#seen.delete(key);
		}
	}
}

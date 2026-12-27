// The codes that add a computer. The owner gets one with the command to paste there, and whoever has it adds one
// computer. In memory: after a restart of the hub they press the button again.

import { hashOf, newSecret } from "../../core/random.ts";

/** Long enough to walk over to the other computer. */
export const CODE_MS = 15 * 60_000;

/** The owner's own open windows. The oldest goes first. */
const CODES_MAX = 20;

export class Codes {
	/** When each ends, by the code's hash, in the order they end. */
	readonly #given = new Map<string, number>();

	give(now: number): { readonly code: string; readonly until: number } {
		this.forget(now);
		const oldest = this.#given.keys().next().value;
		if (this.#given.size >= CODES_MAX && oldest !== undefined) this.#given.delete(oldest);
		const code = newSecret();
		const until = now + CODE_MS;
		this.#given.set(hashOf(code), until);
		return { code, until };
	}

	/** Whether `code` was good. It is used up with that. */
	use(code: string, now: number): boolean {
		this.forget(now);
		return this.#given.delete(hashOf(code));
	}

	forget(now: number): void {
		for (const [code, until] of this.#given) {
			if (until > now) return;
			this.#given.delete(code);
		}
	}
}

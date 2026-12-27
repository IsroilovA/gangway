// Pis that asked to be connected and wait for the owner. In memory: after a restart of the hub the Pi asks again.

import { randomInt } from "node:crypto";

/** Letters that are not mistaken for others and spell nothing (RFC 8628). */
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
export const PAIRING_MS = 10 * 60_000;
/** Far more than one visitor may start in that time, so nobody can fill it alone. */
const WAITING_MAX = 1000;

export type Pairing = {
	readonly code: string;
	readonly name: string;
	readonly secretHash: string;
	readonly until: number;
};

export class Pairings {
	/** By code, in the order they end. */
	readonly #waiting = new Map<string, Pairing>();

	/** A code for the owner to approve, or `undefined` when too many wait or this secret does already. */
	start(name: string, secretHash: string, now: number): string | undefined {
		this.forget(now);
		if (this.#waiting.size >= WAITING_MAX || this.isWaiting(secretHash, now)) return undefined;
		let code: string;
		do code = newCode();
		while (this.#waiting.has(code));
		this.#waiting.set(code, { code, name, secretHash, until: now + PAIRING_MS });
		return code;
	}

	isWaiting(secretHash: string, now: number): boolean {
		this.forget(now);
		return [...this.#waiting.values()].some((pairing) => pairing.secretHash === secretHash);
	}

	giveUp(secretHash: string): void {
		for (const [code, pairing] of this.#waiting) if (pairing.secretHash === secretHash) this.#waiting.delete(code);
	}

	/** The pairing with `code`, however it was typed. */
	find(code: string, now: number): Pairing | undefined {
		this.forget(now);
		return this.#waiting.get(written(code));
	}

	/** As `find`, and it is over: a code works once. */
	take(code: string, now: number): Pairing | undefined {
		const found = this.find(code, now);
		this.#waiting.delete(written(code));
		return found;
	}

	forget(now: number): void {
		for (const [code, { until }] of this.#waiting) {
			if (until > now) return;
			this.#waiting.delete(code);
		}
	}
}

function newCode(): string {
	const letters = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
	return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

/** `typed` as codes are written: people leave out the dash and don't shout. */
function written(typed: string): string {
	const letters = typed.toUpperCase().replace(/[^A-Z]/g, "");
	return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

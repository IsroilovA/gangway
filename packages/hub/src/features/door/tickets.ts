// Tickets: how the hub tells a Pi's address who comes. Each works once, for a minute, at one address and in the one
// browser that asked for it: that browser alone has the state whose hash the ticket holds. In memory only.

import { hashOf, newSecret } from "../../core/random.ts";

export type Ticket = {
	/** The address it opens. */
	readonly label: string;
	/** The sign-in it was given to. */
	readonly session: string;
	readonly stateHash: string;
	/** The page they wanted there. */
	readonly to: string;
};

const TICKET_MS = 60_000;
const TICKETS_MAX = 1000;

export class Tickets {
	/** By the ticket's hash, in the order they end. */
	readonly #given = new Map<string, Ticket & { readonly until: number }>();

	give(ticket: Ticket, now: number): string {
		this.forget(now);
		const oldest = this.#given.keys().next().value;
		if (this.#given.size >= TICKETS_MAX && oldest !== undefined) this.#given.delete(oldest);
		const secret = newSecret();
		this.#given.set(hashOf(secret), { ...ticket, until: now + TICKET_MS });
		return secret;
	}

	/** The ticket for `label` in the browser with `state`. It is used up either way. */
	use(secret: string, label: string, state: string, now: number): Ticket | undefined {
		this.forget(now);
		const key = hashOf(secret);
		const ticket = this.#given.get(key);
		this.#given.delete(key);
		return ticket?.label === label && ticket.stateHash === hashOf(state) ? ticket : undefined;
	}

	forget(now: number): void {
		for (const [key, { until }] of this.#given) {
			if (until > now) return;
			this.#given.delete(key);
		}
	}
}

// Visits: which browser may open which address, of a Pi, a private page or a dev server. A visit is a sign-in at an address
// and nothing more: it lasts as long as that sign-in, and is the same however often someone comes in. So nothing is stored,
// and tabs that open at once don't end each other's. The browser has it in a cookie there, signed by the hub. Whether its
// person may open what is at the address is asked each time, so one that later has something else needs no other visit.

import { createHmac, timingSafeEqual } from "node:crypto";

export type Visit = { readonly label: string; readonly session: string };

export class Visits {
	readonly #secret: string;

	/** `secret`: the hub's, which signs its cookies. */
	constructor(secret: string) {
		this.#secret = secret;
	}

	/** What the browser's cookie says. */
	cookieFor(visit: Visit): string {
		return `${visit.session}.${this.#signed(visit)}`;
	}

	/** The visit at `label` that `cookie` proves. Whether it still stands is asked of its sign-in. */
	at(label: string, cookie: string): Visit | undefined {
		const [session = "", signature = ""] = cookie.split(".");
		const given = Buffer.from(signature);
		const right = Buffer.from(this.#signed({ label, session }));
		return given.length === right.length && timingSafeEqual(given, right) ? { label, session } : undefined;
	}

	#signed({ label, session }: Visit): string {
		return createHmac("sha256", this.#secret)
			.update(JSON.stringify(["visit", label, session]))
			.digest("base64url");
	}
}

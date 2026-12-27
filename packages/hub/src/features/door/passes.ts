// Passes: what a browser shows at an address below the domain, in a cookie there that the hub signed. Nothing about them is
// stored, and none opens anything by itself: whoever it names is asked for each time, and what they may open.
//
// A visit names a sign-in at the hub, and lasts as long as that. It is the same however often someone comes in, so tabs that
// open at once don't end each other's. An admission names nobody the hub knows. It counts once the Pi there says that it does.

import { createHmac, timingSafeEqual } from "node:crypto";
import { type ADMISSION, cookie, cookieIn, KEPT_SECONDS, type VISIT } from "../../core/cookies.ts";

type Kind = typeof VISIT | typeof ADMISSION;

export class Passes {
	readonly #secret: string;

	/** `secret`: the hub's, which signs its cookies. */
	constructor(secret: string) {
		this.#secret = secret;
	}

	/** `id`: of the sign-in, or the admission. */
	cookieFor(kind: Kind, label: string, id: string): string {
		return cookie(kind, `${id}.${this.#signed(kind, label, id)}`, KEPT_SECONDS);
	}

	/** What the pass for `label` in a request's `Cookie` header names, if the hub made it for there. */
	idIn(header: string | undefined, kind: Kind, label: string): string | undefined {
		const [id = "", signature = ""] = (cookieIn(header, kind) ?? "").split(".");
		const given = Buffer.from(signature);
		const right = Buffer.from(this.#signed(kind, label, id));
		return given.length === right.length && timingSafeEqual(given, right) ? id : undefined;
	}

	#signed(kind: Kind, label: string, id: string): string {
		return createHmac("sha256", this.#secret)
			.update(JSON.stringify([kind, label, id]))
			.digest("base64url");
	}
}

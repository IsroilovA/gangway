// The Pis someone may open, as the hub last said: whose word counts in the app, and what it may show.

import type { OpenPi } from "@gangway/protocol";
import { ask } from "../../../core/web/ask.ts";

export class Pis {
	#all: readonly OpenPi[];
	#asking: Promise<boolean> | undefined;

	constructor(all: readonly OpenPi[]) {
		this.#all = all;
	}

	/** The one whose page is at `url`, or that has this origin. */
	at(url: string): OpenPi | undefined {
		return URL.canParse(url) ? this.#all.find(({ address }) => address === new URL(url).origin) : undefined;
	}

	/** Asks the hub again, once for all who want to know at that time. Whether it said: else what it last said counts. */
	again(): Promise<boolean> {
		this.#asking ??= ask<readonly OpenPi[]>("GET", "/api/pis")
			.then(
				(all) => {
					this.#all = all;
					return true;
				},
				() => false,
			)
			.finally(() => {
				this.#asking = undefined;
			});
		return this.#asking;
	}
}

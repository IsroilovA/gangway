// The Pis someone may open, as the hub last said: whose word counts in the app, and what it may show.

import type { OpenPi } from "@gangway/protocol";
import { ask } from "../../../core/web/ask.ts";

export class Pis {
	#all: readonly OpenPi[];

	constructor(all: readonly OpenPi[]) {
		this.#all = all;
	}

	/** The one whose page is at `url`, or that has this origin. */
	at(url: string): OpenPi | undefined {
		return URL.canParse(url) ? this.#all.find(({ address }) => address === new URL(url).origin) : undefined;
	}

	/** Asks the hub again. While that can't be reached, what it last said counts. */
	async again(): Promise<void> {
		this.#all = await ask<readonly OpenPi[]>("GET", "/api/pis").catch(() => this.#all);
	}
}

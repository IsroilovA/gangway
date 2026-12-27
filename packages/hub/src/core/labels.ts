// The labels below the domain, the first part of each address: whose one is, and which are free.

import { LABEL_MAX } from "@gangway/protocol";
import type { Site } from "./feature.ts";
import type { Settings } from "./settings.ts";

/** Nobody's: people would take them for something else, or other programs use them. */
const RESERVED = ["api", "auth", "hub", "mail", "pi", "www"];

export class Labels {
	readonly #reserved: ReadonlySet<string>;
	readonly #sites: () => readonly Site[];

	constructor({ hub }: Pick<Settings, "hub">, sites: () => readonly Site[]) {
		this.#reserved = new Set([...RESERVED, new URL(hub).hostname.split(".")[0] ?? ""]);
		this.#sites = sites;
	}

	/** Who answers at `label`, if anyone has it. */
	siteOf(label: string): Site | undefined {
		return this.#sites().find((site) => site.has(label));
	}

	isFree(label: string): boolean {
		return !this.#reserved.has(label) && this.siteOf(label) === undefined;
	}

	/** The free label that a host of this name gets now: "Anna's Mac" is at `annas-mac.<domain>`. */
	forHost(name: string): string {
		const plain = name
			.normalize("NFKD")
			.toLowerCase()
			// Dropped, not turned into dashes: an apostrophe, and the accents NFKD took off their letters.
			.replace(/['’\p{Mn}]/gu, "")
			.replace(/[^a-z0-9]+/g, "-")
			.slice(0, LABEL_MAX)
			.replace(/^-+|-+$/g, "");
		const base = plain === "" || this.#reserved.has(plain) ? `my-${plain || "pi"}` : plain;
		for (let count = 1; ; count++) {
			const label = count === 1 ? base : `${base}-${count}`;
			if (this.isFree(label)) return label;
		}
	}
}

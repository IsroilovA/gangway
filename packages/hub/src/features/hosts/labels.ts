// The label of a host's address, made from its name: "Anna's Mac" is at `annas-mac.<domain>`.

const LABEL_MAX = 30;

/** Never a host's: people would take it for something else, or other programs use it. */
const RESERVED = ["api", "auth", "hub", "mail", "pi", "www"];

/** A label for `name` that is not in `taken`. */
export function labelFor(name: string, taken: ReadonlySet<string>): string {
	const plain = name
		.normalize("NFKD")
		.toLowerCase()
		// Dropped, not turned into dashes: an apostrophe, and the accents NFKD took off their letters.
		.replace(/['’\p{Mn}]/gu, "")
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, LABEL_MAX)
		.replace(/^-+|-+$/g, "");
	const base = plain === "" || RESERVED.includes(plain) ? `my-${plain || "pi"}` : plain;
	for (let count = 1; ; count++) {
		const label = count === 1 ? base : `${base}-${count}`;
		if (!taken.has(label)) return label;
	}
}

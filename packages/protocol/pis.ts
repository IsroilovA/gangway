// The Pis someone may open, as the hub lists them on its own page and to the switcher in a Pi's title bar.

import { type Checked, list, object, one, text } from "./check.ts";
import { NAME_MAX } from "./pairing.ts";

/**
 * The hub's, not Pi's, at every Pi's address: the Pis whoever asks may open. The page asks for itself, so no Pi learns
 * of the others by its own secret.
 */
export const PIS_PATH = "/__pis";

/** A Pi someone may open. */
export const OpenPi = object({
	id: text({ min: 1, max: 64 }),
	name: text({ min: 1, max: NAME_MAX }),
	/** Its own address: an origin. */
	address: text({ min: 1, max: 300 }),
	online: one(true, false),
});
export type OpenPi = Checked<typeof OpenPi>;

export const OpenPis = object({
	/** The hub's own address. */
	hub: text({ min: 1, max: 300 }),
	/** Online first, each half by name. */
	pis: list(OpenPi, { max: 1000 }),
});
export type OpenPis = Checked<typeof OpenPis>;

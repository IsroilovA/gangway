// What the app showed last: it opens there again, however it was closed.

import { object, optional, parsed, text } from "@gangway/protocol";
import { Appearance } from "./bridge.ts";

export type Last = {
	/** A page of a Pi, with its whole address. */
	readonly url: string;
	/** Known before Pi says it, so that nothing flashes. */
	readonly appearance?: Appearance | undefined;
};

const KEY = "last";
const Last = object({ url: text({ max: 10_000 }), appearance: optional(Appearance) });

export const last = (): Last | undefined => parsed(localStorage.getItem(KEY) ?? "", Last);
export const keepLast = (now: Last): void => localStorage.setItem(KEY, JSON.stringify(now));

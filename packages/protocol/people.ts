// Who may enter a Pi besides its owner. The Pi's plugin has the list of emails and Pi the roles. The hub is told the
// outcome, whole at each change, and keeps the last one it got.

import { type Checked, list, object, text } from "./check.ts";
import { hostPath } from "./pairing.ts";

/** An email. No longer than a name in Pi may be, which it becomes there. Nothing invisible: it would match nobody. */
export const Email = text({ min: 3, max: 200, pattern: /^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u });

/** What a Pi calls a guest. Its own word: another Pi calls the same person something else. */
export const GuestId = text({ min: 1, max: 64, pattern: /^[0-9a-f-]+$/ });

/** The most people a Pi can let in. A report of them all fits the hub's limit for a body. */
export const GUESTS_MAX = 200;

/** `PUT`, with the host's secret as bearer. */
export const guestsPath = <H extends string>(host: H) => `${hostPath(host)}/guests` as const;

export const GuestReport = object({
	guests: list(object({ email: Email, id: GuestId }), { max: GUESTS_MAX }),
});
export type GuestReport = Checked<typeof GuestReport>;

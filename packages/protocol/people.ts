// Who may enter a Pi besides its owner: Pi's people who came by a link, each by the email the hub named. The hub is told
// them whole at each change, and keeps the last report it got.

import { type Checked, list, object, text } from "./check.ts";
import { hostPath } from "./pairing.ts";

/** An email, in lower case. Nothing invisible: it would match nobody. */
export const Email = text({ min: 3, max: 200, pattern: /^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u });

/** The most people the hub takes from a Pi. A report of them all fits its limit for a body. */
export const GUESTS_MAX = 200;

/** `PUT`, with the host's secret as bearer. */
export const guestsPath = <H extends string>(host: H) => `${hostPath(host)}/guests` as const;

export const GuestReport = object({ guests: list(Email, { max: GUESTS_MAX }) });
export type GuestReport = Checked<typeof GuestReport>;

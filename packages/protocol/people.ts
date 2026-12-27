// Who may enter a Pi besides its owner: Pi's people who came by a link, each as the hub named them. The hub is told them
// whole at each change, and keeps the last report it got.

import { type Checked, either, list, object, one, text } from "./check.ts";
import { hostPath } from "./pairing.ts";

/** An email, in lower case. Nothing invisible: it would match nobody. */
export const Email = text({ min: 3, max: 200, pattern: /^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u });

/** What the hub made up for one browser that joins without an email. By itself it opens nothing: the hub signs it there. */
export const Admission = text({ min: 43, max: 43, pattern: /^[\w-]+$/ });

/** Who someone is to hub and Pi: the email they proved, or without one the admission of their browser at this one Pi. */
export const Who = either(object({ by: one("email"), id: Email }), object({ by: one("admission"), id: Admission }));
export type Who = Checked<typeof Who>;

/** The most people the hub takes from a Pi. A report of them all fits its limit for a body. */
export const GUESTS_MAX = 200;

/** `PUT`, with the host's secret as bearer. */
export const guestsPath = <H extends string>(host: H) => `${hostPath(host)}/guests` as const;

export const GuestReport = object({ guests: list(Who, { max: GUESTS_MAX }) });
export type GuestReport = Checked<typeof GuestReport>;

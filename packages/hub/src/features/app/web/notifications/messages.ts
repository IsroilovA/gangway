// What the page in the frame and the app say to each other about notifications. It is a contract others wrote, whose
// cases are in `test/support/notifications.json`: a frame may not ask for notifications, so its page asks the app.

import { type Checked, either, list, type OpenPi, object, one, text, whole } from "@gangway/protocol";
import { appAt } from "../../contract.ts";

const CHANNEL = "pi-notifications";
const version = one(1);
const ask = whole({ min: 1, max: Number.MAX_SAFE_INTEGER });

/** The notifications that are over: one, or all about these places. */
const Over = either(object({ tag: text({ max: 300 }) }), object({ places: list(text({ max: 100 }), { max: 1000 }) }));
export type Over = Checked<typeof Over>;

const Asked = either(
	either(object({ version, kind: one("hello") }), object({ version, kind: one("turnOff"), ask })),
	either(
		/** `key`: whose pushes the browser is to take. */
		object({ version, kind: one("turnOn"), ask, key: text({ max: 87, pattern: /^[\w-]{87}$/ }) }),
		object({ version, kind: one("takeAway"), over: Over }),
	),
);
const Envelope = object({ channel: one(CHANNEL), message: Asked });

/** What a page asked, if it is something the app knows. */
export const askedIn = (data: unknown): Checked<typeof Asked> | undefined =>
	Envelope(data) ? data.message : undefined;

/** `allowed`, `notAsked`, or what is in the way. */
export type Standing = "allowed" | "notAsked" | "denied" | "notOnHomeScreen" | "oldSystem" | "unsupported";

/** Where a browser is reached, from its push service. */
export type PushAddress = { readonly endpoint: string; readonly p256dh: string; readonly auth: string };

export type Outcome =
	| { readonly kind: "turnedOn"; readonly address: PushAddress }
	| { readonly kind: "refused"; readonly why: "denied" | "dismissed" | "failed" }
	| { readonly kind: "turnedOff" };

/** What the app answers a `hello` of `pi`'s page. A tap opens `opens` with the page's address behind it. */
export const hello = ({ name }: OpenPi, standing: Standing, hub: string) =>
	enveloped({ kind: "hello", name, opens: hub + appAt(""), standing });

export const answer = (ask: number, outcome: Outcome) => enveloped({ ask, ...outcome });

const enveloped = (message: object) => ({ channel: CHANNEL, message: { version: 1, ...message } });

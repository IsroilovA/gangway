// Pi's bridge to a page that frames it, as far as the app needs it: `plugins/host-bridge/spec` in Pi Roam. A Pi's page
// says `hello`, and hears where the screen isn't its own. Then it says where in Pi it is, now and after each move, and `bye` when it leaves.

import { type Checked, either, object, one, text } from "@gangway/protocol";

const CHANNEL = "pi-host";
const version = one(1);

/** The person's choice in Pi, or what their device has. */
export const Appearance = one("system", "light", "dark");
export type Appearance = Checked<typeof Appearance>;

const Said = either(
	object({ version, kind: one("hello"), appearance: Appearance }),
	either(
		either(
			object({ version, kind: one("appearance"), preference: Appearance }),
			object({ version, kind: one("bye") }),
		),
		/** `key`: a path and query in Pi. */
		object({ version, kind: one("route"), key: text({ min: 1, max: 8192 }) }),
	),
);
const Envelope = object({ channel: one(CHANNEL), message: Said });

/** What a page said, if it is something the app listens to. */
export const saidIn = (data: unknown): Checked<typeof Said> | undefined => (Envelope(data) ? data.message : undefined);

/** How far from each edge a page stays with what is to be read and pressed: the notch, the home bar. */
export type Insets = { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };

/** Has the page go to `url` without loading anew. */
export const goTo = (url: URL) => ({
	channel: CHANNEL,
	message: { version: 1, kind: "navigate", key: url.pathname + url.search, entry: "push" },
});

/** What the app answers a `hello`, and says again as `values` when the screen changes. `sequence` grows. */
export const told = (kind: "hello" | "values", sequence: number, insets: Insets, width: number) => ({
	channel: CHANNEL,
	message: {
		version: 1,
		kind,
		sequence,
		values: {
			insets,
			// No bar of the app's own, so Pi's begins where the safe area does.
			titlebarArea: { x: insets.left, y: insets.top, width: width - insets.left - insets.right, height: 0 },
			titlebarAreaInsetRight: insets.right,
			regions: [],
		},
		...(kind === "hello" ? { capabilities: ["route"] } : {}),
	},
});

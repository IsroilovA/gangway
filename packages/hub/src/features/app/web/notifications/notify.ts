// Notifies for the Pi in the frame, once its page asks for it. The Pi sends its pushes to the browser's push service by
// itself: neither the hub nor this page sees one.

import type { OpenPi } from "@gangway/protocol";
import type { Listener } from "../hear.ts";
import type { Pis } from "../pis.ts";
import { answer, askedIn, hello, type Outcome } from "./messages.ts";
import { standing, subscribe, takeAway, unsubscribe } from "./subscriptions.ts";

export const notifies =
	(pis: Pis): Listener =>
	async (data, { pi, say }) => {
		const asked = askedIn(data);
		switch (asked?.kind) {
			case "hello": {
				// It may have a new name at the hub.
				await pis.again();
				const now = pis.at(pi.address);
				if (now !== undefined) say(hello(now, standing(), location.origin));
				return;
			}
			case "turnOn":
				return say(answer(asked.ask, await turnOn(pis, pi, asked.key)));
			case "turnOff":
				await unsubscribe(pi);
				return say(answer(asked.ask, { kind: "turnedOff" }));
			case "takeAway":
				return takeAway(pi, asked.over);
		}
	};

/** Asks the person before anything else: the press in the frame counts out here for a moment only. */
async function turnOn(pis: Pis, { address }: OpenPi, key: string): Promise<Outcome> {
	try {
		const { permission } = Notification;
		// Not all browsers insist on a press, and a page could have the person asked at any time.
		if (permission === "default" && !navigator.userActivation.isActive) return { kind: "refused", why: "failed" };
		const said = permission === "granted" ? permission : await Notification.requestPermission();
		if (said !== "granted") return { kind: "refused", why: said === "denied" ? "denied" : "dismissed" };
		// This window may be older than a sign-out in another, or than the Pi's removal.
		const pi = (await pis.again()) ? pis.at(address) : undefined;
		if (pi === undefined) return { kind: "refused", why: "failed" };
		return { kind: "turnedOn", address: await subscribe(pi, key) };
	} catch {
		return { kind: "refused", why: "failed" };
	}
}

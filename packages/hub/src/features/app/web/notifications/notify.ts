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
				return say(answer(asked.ask, await turnOn(pi, asked.key)));
			case "turnOff":
				await unsubscribe(pi);
				return say(answer(asked.ask, { kind: "turnedOff" }));
			case "takeAway":
				return takeAway(pi, asked.over);
		}
	};

/** Asks the person before anything else: the press in the frame counts out here for a moment only. */
async function turnOn(pi: OpenPi, key: string): Promise<Outcome> {
	try {
		const { permission } = Notification;
		const said = permission === "granted" ? permission : await Notification.requestPermission();
		if (said !== "granted") return { kind: "refused", why: said === "denied" ? "denied" : "dismissed" };
		return { kind: "turnedOn", address: await subscribe(pi, key) };
	} catch {
		return { kind: "refused", why: "failed" };
	}
}

// Whom the app listens to: the page in its frame, at the address of one of the person's Pis. The browser says which it
// is, and nothing in a message does.

import type { OpenPi } from "@gangway/protocol";
import type { Pis } from "./pis.ts";

/** The Pi in the frame that said something. What `say` tells it reaches no other page. */
export type Speaker = { readonly pi: OpenPi; readonly say: (data: unknown, port?: MessagePort) => void };

/** Something the app does for Pis. It knows by `data` whether that is for it. */
export type Listener = (data: unknown, speaker: Speaker) => void;

/** Until the function it answers is called. */
export function hear(frame: HTMLIFrameElement, pis: Pis, listeners: readonly Listener[]): () => void {
	const hears = async ({ source, origin, data }: MessageEvent<unknown>) => {
		if (source === null || source !== frame.contentWindow) return;
		// One that was connected since is in Pi's switcher already. One that is known is heard at once: a press in there
		// counts out here for a moment only.
		if (pis.at(origin) === undefined) await pis.again();
		const pi = pis.at(origin);
		if (pi === undefined) return;
		const say: Speaker["say"] = (data, port) =>
			frame.contentWindow?.postMessage(data, origin, port === undefined ? [] : [port]);
		for (const listener of listeners) listener(data, { pi, say });
	};
	addEventListener("message", hears);
	return () => removeEventListener("message", hears);
}

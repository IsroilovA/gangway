// A Pi on the whole screen, in the hub's own app. The switcher in Pi's title bar moves the frame, and what isn't a Pi's
// leaves it. What the app does with the Pi in there are parts of their own, which `Framed` puts together.

import type { OpenPi } from "@gangway/protocol";
import { useEffect, useLayoutEffect, useRef } from "react";
import { wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import { APP_PATH, shownAt } from "../contract.ts";
import { follow } from "./follow.ts";
import { hear } from "./hear.ts";
import { keepLast, last } from "./last.ts";
import { notifies } from "./notifications/notify.ts";
import { keepOnly } from "./notifications/subscriptions.ts";
import { onTap } from "./notifications/taps.ts";
import { Pis } from "./pis.ts";
import { paint } from "./screen.ts";

export const path = APP_PATH;

/** Whoever has this browser next gets nobody's notifications. */
export const signedOut = () => keepOnly([]);

/** What Pi's page uses, for whichever Pi the frame shows: without the `*`, only the first would have it. */
const ALLOWED = ["clipboard-read", "clipboard-write", "microphone", "fullscreen"].map((name) => `${name} *`).join("; ");

export function Page() {
	const { value: pis, error } = useAsked<readonly OpenPi[]>("/api/pis");
	useLayoutEffect(() => paint(last()?.appearance), []);
	if (error !== undefined)
		return (
			<main className="page middle">
				<p className="problem" role="alert">
					{wordsFor(error)}
				</p>
				<button className="button" onClick={() => location.reload()} type="button">
					Try again
				</button>
			</main>
		);
	return pis === undefined ? null : <Framed pis={pis} />;
}

function Framed({ pis: all }: { readonly pis: readonly OpenPi[] }) {
	const frame = useRef<HTMLIFrameElement>(null);
	useEffect(() => {
		const shown = frame.current;
		if (shown === null) return;
		const pis = new Pis(all);
		const before = last();
		const url = shownAt(location.search) ?? before?.url;
		const kept = keepOnly(all);
		// Nothing was open yet, or it isn't theirs any more.
		if (url === undefined || pis.at(url) === undefined) return void kept.finally(() => location.replace("/"));
		// From now on, coming back here is coming back to where they were.
		history.replaceState(null, "", APP_PATH);
		const start = { url, appearance: before?.appearance };
		keepLast(start);
		const { listener, show, stop } = follow(shown, start);
		const deafen = hear(shown, pis, [listener, notifies(pis)]);
		const untap = onTap(async (tapped) => {
			const to = shownAt(new URL(tapped).search) ?? "";
			if (pis.at(to) === undefined) await pis.again();
			const isTheirs = pis.at(to) !== undefined;
			if (isTheirs) show(to);
			return isTheirs;
		});
		shown.src = url;
		return () => {
			untap();
			deafen();
			stop();
		};
	}, [all]);
	return <iframe allow={ALLOWED} className="app" ref={frame} title="Pi" />;
}

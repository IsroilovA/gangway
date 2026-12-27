// A Pi on the whole screen, in the hub's own app. The switcher in Pi's title bar moves the frame, and what isn't a Pi's
// leaves it. Which Pi it shows, the page in it says, by the origin of its messages.

import type { OpenPi } from "@gangway/protocol";
import { useEffect, useLayoutEffect, useRef } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import { APP_PATH, shownAt } from "../contract.ts";
import { saidIn, told } from "./bridge.ts";
import { keepLast, type Last, last } from "./last.ts";
import { fitScreen, insets, paint } from "./screen.ts";

export const path = APP_PATH;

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

function Framed({ pis }: { readonly pis: readonly OpenPi[] }) {
	const frame = useRef<HTMLIFrameElement>(null);
	useEffect(() => {
		const shown = frame.current;
		if (shown === null) return;
		const before = last();
		const url = shownAt(location.search) ?? before?.url;
		// Nothing was open yet, or it isn't theirs any more.
		if (url === undefined || !isAt(pis, url)) return location.replace("/");
		// From now on, coming back here is coming back to where they were.
		history.replaceState(null, "", APP_PATH);
		keepLast({ url, appearance: before?.appearance });
		shown.src = url;
		return follow(shown, pis, { url, appearance: before?.appearance });
	}, [pis]);
	return <iframe allow={ALLOWED} className="app" ref={frame} title="Pi" />;
}

const isAt = (pis: readonly OpenPi[], url: string): boolean =>
	URL.canParse(url) && pis.some(({ address }) => address === new URL(url).origin);

/** Listens to the Pi in `frame`, and tells it about the screen, until the function it answers is called. */
function follow(frame: HTMLIFrameElement, pis: readonly OpenPi[], start: Last): () => void {
	let known = pis;
	let sequence = 0;
	let { url, appearance } = start;
	const keep = () => {
		paint(appearance);
		keepLast({ url, appearance });
	};
	/** Says `kind` to the page of `origin`. */
	const say = (kind: "hello" | "values", origin: string) =>
		frame.contentWindow?.postMessage(told(kind, ++sequence, insets(), innerWidth), origin);
	/** The Pi that said hello last. */
	let origin: string | undefined;

	const hear = async (event: MessageEvent<unknown>) => {
		const said = event.source === frame.contentWindow ? saidIn(event.data) : undefined;
		if (said === undefined) return;
		// One that was connected since is in Pi's switcher already.
		if (!isAt(known, event.origin)) known = await ask<readonly OpenPi[]>("GET", "/api/pis").catch(() => known);
		if (!isAt(known, event.origin)) return;
		switch (said.kind) {
			case "hello":
				origin = event.origin;
				appearance = said.appearance;
				say("hello", origin);
				return;
			case "appearance":
				appearance = said.preference;
				keep();
				return;
			case "route": {
				const now = new URL(said.key, event.origin);
				if (now.origin === event.origin) url = now.href;
				// Only now: a page without a sign-in says hello too, and doesn't know what the person chose.
				keep();
			}
		}
	};
	addEventListener("message", hear);
	const stopFitting = fitScreen(frame, () => {
		if (origin !== undefined) say("values", origin);
	});
	return () => {
		removeEventListener("message", hear);
		stopFitting();
	};
}

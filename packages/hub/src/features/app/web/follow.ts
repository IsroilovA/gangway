// Follows the Pi in the frame by its bridge: where in it the person is, and whether they chose light or dark. The app
// keeps that, and looks the same all around. And it tells the Pi where the screen isn't its own.

import { saidIn, told } from "./bridge.ts";
import type { Listener, Speaker } from "./hear.ts";
import { keepLast, type Last } from "./last.ts";
import { fitScreen, insets, paint } from "./screen.ts";

/** `start`: what the frame shows first. */
export function follow(frame: HTMLIFrameElement, start: Last) {
	let sequence = 0;
	let { url, appearance } = start;
	/** The Pi that said hello last. */
	let shown: Speaker | undefined;
	const keep = () => {
		paint(appearance);
		keepLast({ url, appearance });
	};
	const tell = (kind: "hello" | "values") => shown?.say(told(kind, ++sequence, insets(), innerWidth));

	const listener: Listener = (data, speaker) => {
		const said = saidIn(data);
		switch (said?.kind) {
			case "hello":
				shown = speaker;
				appearance = said.appearance;
				tell("hello");
				return;
			case "appearance":
				appearance = said.preference;
				keep();
				return;
			case "route": {
				const { address } = speaker.pi;
				const now = new URL(said.key, address);
				if (now.origin === address) url = now.href;
				// Only now: a page without a sign-in says hello too, and doesn't know what the person chose.
				keep();
			}
		}
	};
	return { listener, stop: fitScreen(frame, () => tell("values")) };
}

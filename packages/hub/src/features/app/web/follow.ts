// Follows the Pi in the frame by its bridge: where in it the person is, and whether they chose light or dark. The app
// keeps that, and looks the same all around. And it tells the Pi where the screen isn't its own.

import { goTo, saidIn, told } from "./bridge.ts";
import type { Listener, Speaker } from "./hear.ts";
import { keepLast, type Last } from "./last.ts";
import { fitScreen, insets, paint } from "./screen.ts";

/** `start`: what the frame shows first. */
export function follow(frame: HTMLIFrameElement, start: Last) {
	let sequence = 0;
	let { url, appearance } = start;
	/** The Pi that is in there, once it said hello and until it says goodbye. */
	let shown: Speaker | undefined;
	const keep = () => {
		paint(appearance);
		keepLast({ url, appearance });
	};
	const values = (kind: "hello" | "values") => told(kind, ++sequence, insets(), innerWidth);
	/** Answers a hello. The page can't say goodbye through its window, which is gone by then, so it gets a port for that. */
	const greet = (speaker: Speaker) => {
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = ({ data }) => {
			if (saidIn(data)?.kind === "bye" && shown === speaker) shown = undefined;
		};
		shown = speaker;
		speaker.say(values("hello"), port2);
	};
	/** Moves the frame to a page of a Pi. The Pi that is in there goes by itself. */
	const show = (to: string) => {
		if (shown?.pi.address === new URL(to).origin) shown.say(goTo(new URL(to)));
		else frame.src = to;
	};

	const listener: Listener = (data, speaker) => {
		const said = saidIn(data);
		switch (said?.kind) {
			case "hello":
				appearance = said.appearance;
				greet(speaker);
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
	return { listener, show, stop: fitScreen(frame, () => shown?.say(values("values"))) };
}

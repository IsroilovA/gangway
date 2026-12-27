// The phone's screen around the frame. Only the outermost page is told of its notch, its bars and its keyboard.

import type { Appearance, Insets } from "./bridge.ts";

/** The insets, as `style.css` puts them on the root. */
export function insets(): Insets {
	const style = getComputedStyle(document.documentElement);
	const inset = (side: string) => Number.parseFloat(style.getPropertyValue(`--inset-${side}`)) || 0;
	// The keyboard covers the home bar.
	const covered = innerHeight - seen().height;
	return {
		top: inset("top"),
		right: inset("right"),
		bottom: Math.max(0, inset("bottom") - covered),
		left: inset("left"),
	};
}

/** The part of the page above the keyboard. Safari doesn't make the page smaller for it, but moves it up. */
function seen(): { readonly top: number; readonly height: number } {
	const { visualViewport: view } = window;
	// Zoomed in, it is the part someone looks at, and no keyboard.
	return view === null || view.scale > 1.01
		? { top: 0, height: innerHeight }
		: { top: view.offsetTop, height: view.height };
}

/**
 * Keeps `frame` in that part, and tells `changed` of each other size. Until the function it answers is called. The page
 * stays as large as it is: a phone would zoom in on Pi's smaller fields, and leave the frame half off the screen.
 */
export function fitScreen(frame: HTMLElement, changed: () => void): () => void {
	const fit = () => {
		const { top, height } = seen();
		frame.style.top = `${top}px`;
		frame.style.height = `${height}px`;
	};
	const resize = () => {
		fit();
		changed();
	};
	fit();
	const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
	if (viewport !== null) viewport.content = `${viewport.content.replace(/, maximum-scale=1$/, "")}, maximum-scale=1`;
	visualViewport?.addEventListener("resize", resize);
	visualViewport?.addEventListener("scroll", fit);
	return () => {
		visualViewport?.removeEventListener("resize", resize);
		visualViewport?.removeEventListener("scroll", fit);
	};
}

/** Pi's ground, which is the hub's too: `--ground` in `style.css`. */
const GROUND = { light: "#fcfcfc", dark: "#1b1b1b" } as const;

/** Has what is around the frame, the phone's status bar above all, as light or dark as the Pi in it. */
export function paint(appearance: Appearance = "system"): void {
	const { style } = document.documentElement;
	const chosen = appearance === "system" ? undefined : appearance;
	style.colorScheme = chosen ?? "";
	// Safari leaves a `light-dark()` as it was when only the scheme changes.
	style.setProperty("--ground", chosen === undefined ? "" : GROUND[chosen]);
	for (const scheme of ["light", "dark"] as const)
		document
			.querySelector(`meta[name="theme-color"][media*="${scheme}"]`)
			?.setAttribute("content", GROUND[chosen ?? scheme]);
}

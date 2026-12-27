import { CHANGED, CHANGES_PATH } from "../contract.ts";

/** Three times as long as the hub is ever silent. */
const SILENT_MS = 30_000;
const AGAIN_MS = 2_000;

/**
 * Calls `look` whenever what the hub's lists show may be another, for as long as the page is looked at, until the
 * function it answers is called. Something may have changed unheard while there was no connection, so each new one
 * counts as a change. So does one that stays lost for a moment: `look` then finds out why. Sooner it would get in the
 * way of someone who just signed out here, which ends it too.
 *
 * It connects again by itself: a browser does so only after some failures, and never after Cloudflare said that the hub
 * is away.
 */
export function followChanges(look: () => void): () => void {
	let source: EventSource | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stop = () => {
		clearTimeout(timer);
		source?.close();
	};
	const start = () => {
		stop();
		if (document.visibilityState !== "visible") return;
		const lost = () => {
			stop();
			timer = setTimeout(() => {
				look();
				start();
			}, AGAIN_MS);
		};
		const heard = () => {
			clearTimeout(timer);
			timer = setTimeout(lost, SILENT_MS);
		};
		source = new EventSource(CHANGES_PATH);
		source.onopen = look;
		source.onerror = lost;
		source.onmessage = ({ data }) => {
			heard();
			if (data === CHANGED) look();
		};
		heard();
	};
	start();
	document.addEventListener("visibilitychange", start);
	return () => {
		stop();
		document.removeEventListener("visibilitychange", start);
	};
}

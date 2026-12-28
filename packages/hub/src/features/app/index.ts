// The hub as an app on a home screen. An installed app belongs to one origin and each Pi has its own, so the app is the
// hub, and one page of it shows a Pi in a frame. In a browser's tab a Pi opens at its own address.

import { fileURLToPath } from "node:url";
import type { Feature } from "../../core/feature.ts";
import { fileAnswer } from "../../core/files.ts";
import { addressOf } from "../../core/places.ts";
import { route } from "../../core/route.ts";
import type { Settings } from "../../core/settings.ts";
import { APP_PATH, WORKER_PATH } from "./contract.ts";

const WORKER = fileURLToPath(new URL("./web/notifications/worker.js", import.meta.url));

export function createApp(settings: Settings): Feature {
	const worker = fileAnswer(WORKER, "no-cache");
	return {
		// Published pages and dev servers are at such addresses too. They say themselves that nobody else may show them.
		pages: [{ path: APP_PATH, access: "signed-in", frames: addressOf(settings, "*") }],
		// For everyone: a browser looks for a newer one by itself, also while nobody is signed in.
		routes: [route({ method: "GET", path: WORKER_PATH, access: "public", handle: () => worker })],
	};
}

// The hub as an app on a home screen. An installed app belongs to one origin and each Pi has its own, so the app is the
// hub, and one page of it shows a Pi in a frame. In a browser's tab a Pi opens at its own address.

import type { Feature } from "../../core/feature.ts";
import { addressOf } from "../../core/places.ts";
import type { Settings } from "../../core/settings.ts";
import { APP_PATH } from "./contract.ts";

export function createApp(settings: Settings): Feature {
	// Published pages and dev servers are at such addresses too. They say themselves that nobody else may show them.
	return { pages: [{ path: APP_PATH, access: "signed-in", frames: addressOf(settings, "*") }] };
}

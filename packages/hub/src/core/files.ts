// Files the build left for the hub to hand out, read once: those of one build belong together.

import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { Answer } from "./answer.ts";

const TYPES: Readonly<Record<string, string>> = {
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
	".webmanifest": "application/manifest+json",
};

/** `keep`: for how long a browser may, as `Cache-Control` says it. */
export const fileAnswer = (path: string, keep: string): Answer => ({
	status: 200,
	headers: [
		["content-type", TYPES[extname(path)] ?? "application/octet-stream"],
		["cache-control", keep],
	],
	body: readFileSync(path),
});

const MANIFEST = "manifest.webmanifest";
const ICONS = "icons";

/**
 * What a phone needs to put an address on its home screen, by path: the manifest and the icons in `folder`. It asks
 * without cookies, so they are for everyone. Nobody keeps them, neither the browser nor a proxy: their names stay when the
 * icon changes, and they are asked for only when the app is put there.
 */
export const homeScreenIn = (folder: string): ReadonlyMap<string, Answer> =>
	new Map(
		[MANIFEST, ...readdirSync(join(folder, ICONS)).map((name) => `${ICONS}/${name}`)].map((name) => [
			`/${name}`,
			fileAnswer(join(folder, name), "no-store"),
		]),
	);

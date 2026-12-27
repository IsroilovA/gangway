// Draws the hub's icons for home screens from its mark. Run it when the mark changes, and commit what it made.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startBrowser } from "../test/support/browser.ts";

const web = new URL("../packages/hub/src/core/web/", import.meta.url);
const mark = readFileSync(new URL("icon.svg", web), "utf8");
/** Phones cut these to a shape of their own, so the ground reaches every edge. */
const whole = mark.replace(' rx="8"', "");

const browser = await startBrowser();
for (const [name, size, svg] of [
	["icon-192", 192, mark],
	["icon-512", 512, mark],
	["maskable-192", 192, whole],
	["maskable-512", 512, whole],
	["apple-touch-icon", 180, whole],
] as const) {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
	await page.screenshot({
		path: fileURLToPath(new URL(`public/icons/${name}.png`, web)),
		omitBackground: true,
	});
}
await browser.close();

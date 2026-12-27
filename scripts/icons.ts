// Makes the hub's files of the logo: `logo.svg` and `tab.svg`, which stand freely on a page, and the icons for home
// screens, which have a ground. Run it when the logo changes, and commit what it made.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type LogoColor, type LogoGrid, logoLinks, logoSize, logoTiles } from "../packages/protocol/logo.ts";
import { startBrowser } from "../test/support/browser.ts";

const DARK = "#171614";
/** Shows on light and on dark. */
const LINK = "#8b8b86";
const LINK_ON_GROUND = "#eee";
const COLORS: Readonly<Record<LogoColor, string>> = {
	coral: "#e48a7a",
	blue: "#4f8eb3",
	cyan: "#7fc8c6",
	yellow: "#eab65d",
};

type Drawing = {
	readonly grid: Omit<LogoGrid, "margin">;
	/** A link's width. */
	readonly link: number;
	/** Of a tile's corners. */
	readonly round: number;
	/** A tile's π, from the tile's corner. */
	readonly letter?: string;
};
const LOGO: Drawing = {
	grid: { tile: 16, gap: 4, grip: 1 },
	link: 2,
	round: 3,
	letter: "m2 3h12v3h-2v7h-3v-7h-2v7h-3v-7h-2z",
};
/** For the browser's tab, where the letters are too small. */
const TAB: Drawing = { grid: { tile: 7, gap: 2, grip: 0 }, link: 1, round: 1 };

/** On a ground of its own, whose corners are round by `corner`. */
type Ground = { readonly margin: number; readonly corner: number };

function draw({ grid: free, link, round, letter }: Drawing, ground?: Ground): string {
	const grid = { ...free, margin: ground?.margin ?? 0 };
	const size = logoSize(grid);
	const tiles = logoTiles(grid);
	const letters = tiles.map(({ x, y }) => `M${x} ${y}${letter}`).join("");
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">`,
		...(ground === undefined
			? []
			: [`<rect width="${size}" height="${size}" rx="${ground.corner}" fill="${DARK}"/>`]),
		...tiles.map(
			({ color, x, y }) =>
				`<rect x="${x}" y="${y}" width="${grid.tile}" height="${grid.tile}" rx="${round}" fill="${COLORS[color]}"/>`,
		),
		...(letter === undefined ? [] : [`<path d="${letters}" fill="${DARK}"/>`]),
		`<path d="${logoLinks(grid)}" stroke="${ground === undefined ? LINK : LINK_ON_GROUND}" stroke-width="${link}"/></svg>\n`,
	].join("");
}

const web = new URL("../packages/hub/src/core/web/", import.meta.url);
writeFileSync(new URL("logo.svg", web), draw(LOGO));
writeFileSync(new URL("tab.svg", web), draw(TAB));

const icon = draw(LOGO, { margin: 14, corner: 14 });
/** Phones cut these to a shape of their own, so the ground reaches every edge. */
const whole = draw(LOGO, { margin: 14, corner: 0 });
const browser = await startBrowser();
for (const [name, size, svg] of [
	["icon-192", 192, icon],
	["icon-512", 512, icon],
	["maskable-192", 192, whole],
	["maskable-512", 512, whole],
	// With less around it, its lines fall on whole pixels at this size too.
	["apple-touch-icon", 180, draw(LOGO, { margin: 12, corner: 0 })],
] as const) {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
	await page.screenshot({
		path: fileURLToPath(new URL(`public/icons/${name}.png`, web)),
		omitBackground: true,
	});
}
await browser.close();

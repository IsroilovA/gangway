// Makes the hub's files of the logo: `icon.svg`, `tab.svg` and the icons for home screens. Run it when the logo changes,
// and commit what it made.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type LogoColor, type LogoGrid, logoLinks, logoSize, logoTiles } from "../packages/protocol/logo.ts";
import { startBrowser } from "../test/support/browser.ts";

const GROUND = "#171614";
const LINK = "#eee";
const COLORS: Readonly<Record<LogoColor, string>> = {
	coral: "#e48a7a",
	blue: "#4f8eb3",
	cyan: "#7fc8c6",
	yellow: "#eab65d",
};

type Drawing = {
	readonly grid: LogoGrid;
	/** A link's width. */
	readonly link: number;
	/** Of a tile's corners. */
	readonly round: number;
	/** A tile's π, from the tile's corner. */
	readonly letter?: string;
};
const LOGO: Drawing = {
	grid: { margin: 14, tile: 16, gap: 4, grip: 1 },
	link: 2,
	round: 3,
	letter: "m2 3h12v3h-2v7h-3v-7h-2v7h-3v-7h-2z",
};
/** For the browser's tab, where the letters are too small. */
const TAB: Drawing = { grid: { margin: 2, tile: 5, gap: 2, grip: 0 }, link: 1, round: 1 };

/** `corner`: of the ground. `cut`: how much of each edge is left out. */
function draw({ grid, link, round, letter }: Drawing, { corner = 0, cut = 0 }): string {
	const size = logoSize(grid);
	const tiles = logoTiles(grid);
	const letters = tiles.map(({ x, y }) => `M${x} ${y}${letter}`).join("");
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${cut} ${cut} ${size - 2 * cut} ${size - 2 * cut}">`,
		`<rect width="${size}" height="${size}" rx="${corner}" fill="${GROUND}"/>`,
		...tiles.map(
			({ color, x, y }) =>
				`<rect x="${x}" y="${y}" width="${grid.tile}" height="${grid.tile}" rx="${round}" fill="${COLORS[color]}"/>`,
		),
		...(letter === undefined ? [] : [`<path d="${letters}" fill="${GROUND}"/>`]),
		`<path d="${logoLinks(grid)}" stroke="${LINK}" stroke-width="${link}"/></svg>\n`,
	].join("");
}

const web = new URL("../packages/hub/src/core/web/", import.meta.url);
const icon = draw(LOGO, { corner: 14 });
writeFileSync(new URL("icon.svg", web), icon);
writeFileSync(new URL("tab.svg", web), draw(TAB, { corner: 3.5 }));

/** Phones cut these to a shape of their own, so the ground reaches every edge. */
const whole = draw(LOGO, {});
const browser = await startBrowser();
for (const [name, size, svg] of [
	["icon-192", 192, icon],
	["icon-512", 512, icon],
	["maskable-192", 192, whole],
	["maskable-512", 512, whole],
	// Cut, so that its lines fall on whole pixels at this size too.
	["apple-touch-icon", 180, draw(LOGO, { cut: 2 })],
] as const) {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
	await page.screenshot({
		path: fileURLToPath(new URL(`public/icons/${name}.png`, web)),
		omitBackground: true,
	});
}
await browser.close();

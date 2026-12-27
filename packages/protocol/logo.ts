// Gangway's logo: four Pis, linked. Whoever shows it takes it from here, and gives it its size and colours. The hub's
// files of it are made by `scripts/icons.ts`.

/** In whole units, so that it is sharp where one is a whole number of pixels. */
export type LogoGrid = {
	/** Around the four tiles. */
	readonly margin: number;
	/** A tile's side. */
	readonly tile: number;
	/** Between two tiles. */
	readonly gap: number;
	/** How far a link goes into the tiles at its ends. */
	readonly grip: number;
};

/** The colours are those of Pi's own logo. */
const TILES = [
	["coral", 0, 0],
	["blue", 1, 0],
	["cyan", 0, 1],
	["yellow", 1, 1],
] as const;

export type LogoColor = (typeof TILES)[number][0];

export const logoSize = ({ margin, tile, gap }: LogoGrid): number => 2 * (margin + tile) + gap;

export const logoTiles = ({ margin, tile, gap }: LogoGrid) =>
	TILES.map(([color, column, row]) => ({
		color,
		x: margin + column * (tile + gap),
		y: margin + row * (tile + gap),
	}));

/** The links, as the path of a line. */
export function logoLinks({ margin, tile, gap, grip }: LogoGrid): string {
	const from = margin + tile - grip;
	const length = gap + 2 * grip;
	const middles = [margin + tile / 2, margin + tile + gap + tile / 2];
	return middles.map((at) => `M${from} ${at}h${length}M${at} ${from}v${length}`).join("");
}

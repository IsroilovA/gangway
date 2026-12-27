// The logo as an icon beside Pi's own: no letters, which are too small there, and Pi's logo colours.

import { type LogoColor, type LogoGrid, logoLinks, logoSize, logoTiles } from "../protocol/logo.ts";

const GRID: LogoGrid = { margin: 2, tile: 6, gap: 4, grip: 0 };
const SIZE = logoSize(GRID);
const STYLE = {
	display: "block",
	flex: "none",
	inlineSize: "var(--semantic-dimension-size-icon)",
	blockSize: "var(--semantic-dimension-size-icon)",
} as const;
const COLORS: Readonly<Record<LogoColor, string>> = {
	blue: "var(--semantic-color-logo-symbol-1)",
	coral: "var(--semantic-color-logo-symbol-2)",
	yellow: "var(--semantic-color-logo-symbol-3)",
	cyan: "var(--semantic-color-logo-symbol-4)",
};

export function GangwayLogo() {
	return (
		<svg aria-hidden="true" style={STYLE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
			<path d={logoLinks(GRID)} stroke="currentColor" strokeWidth="2" />
			{logoTiles(GRID).map(({ color, x, y }) => (
				<rect height={GRID.tile} key={color} rx="1" style={{ fill: COLORS[color] }} width={GRID.tile} x={x} y={y} />
			))}
		</svg>
	);
}

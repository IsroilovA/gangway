import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { layFromPi } from "./from-pi.ts";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const colors = readFileSync(path("src/core/web/colors.css"), "utf8");
/** The hub's grounds in `text`, where no style reaches: `%ground-dark%` is what `colors.css` says of `--ground-dark`. */
const withGrounds = (text: string): string =>
	text.replace(/%(ground-\w+)%/g, (_, name) => {
		const color = colors.match(new RegExp(`--${name}: (.+);`))?.[1];
		if (color === undefined) throw new Error(`colors.css has no --${name}`);
		return color;
	});

export default defineConfig({
	root: path("src/core/web"),
	plugins: [
		react(),
		{
			name: "grounds",
			transformIndexHtml: { order: "pre", handler: withGrounds },
			closeBundle: () => {
				const manifest = path("dist/manifest.webmanifest");
				writeFileSync(manifest, withGrounds(readFileSync(manifest, "utf8")));
			},
		},
		{ name: "from-pi", closeBundle: () => layFromPi(path("dist")) },
	],
	// Nothing inline: the pages' policy runs and shows only files.
	build: { outDir: path("dist"), emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});

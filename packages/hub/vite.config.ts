import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { layPiEnv } from "./pi-env.ts";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
	root: path("src/core/web"),
	plugins: [react(), { name: "pi-env", closeBundle: () => layPiEnv(path("dist")) }],
	// Nothing inline: the pages' policy runs and shows only files.
	build: { outDir: path("dist"), emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});

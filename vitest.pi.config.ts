import { defineConfig } from "vitest/config";

// The hub with a real temporary Pi. Slow.
export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		globalSetup: "test/support/temporary-folder.ts",
		testTimeout: 120_000,
		hookTimeout: 120_000,
		fileParallelism: false,
	},
});

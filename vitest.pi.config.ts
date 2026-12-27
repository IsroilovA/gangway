import { defineConfig } from "vitest/config";

// The hub with a real temporary Pi. Slow, and it fetches Pi Roam the first time.
export default defineConfig({
	test: { include: ["test/**/*.test.ts"], testTimeout: 120_000, hookTimeout: 600_000, fileParallelism: false },
});

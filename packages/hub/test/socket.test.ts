// The hub as it runs on a server: at a socket file, which no other program there can open, and asked by Docker whether it works.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { providerEnv, testHub } from "./support/hub.ts";

it("starts where a killed one left its socket, and says whether it works", async () => {
	const folder = mkdtempSync(join(tmpdir(), "gangway-socket-"));
	const path = join(folder, "hub.sock");
	writeFileSync(path, "left behind");
	// The only one, so people go straight to it. Docker must not.
	let asked = 0;
	const provider = createServer((_request, response) => {
		asked++;
		response.end();
	});
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const { port } = provider.address() as AddressInfo;
	const signIn = { SIGN_IN: "one", ...providerEnv("one", `http://127.0.0.1:${port}/`) };
	const hub = await testHub(signIn, (settings) => ({ ...settings, listen: { path } }));
	const env = {
		HUB_URL: hub.settings.hub,
		PI_DOMAIN: hub.settings.domain,
		HUB_SECRET: hub.settings.secret,
		OWNER_EMAIL: hub.settings.owner,
		LISTEN: path,
	};
	const healthy = () =>
		new Promise<number | null>((resolve) => {
			const program = fileURLToPath(new URL("../src/healthy.ts", import.meta.url));
			spawn(process.execPath, [program], { env }).on("exit", resolve);
		});
	try {
		expect(await healthy()).toBe(0);
		expect(asked).toBe(0);
	} finally {
		await hub.stop();
		provider.close();
	}
	expect(await healthy()).toBe(1);
	rmSync(folder, { recursive: true, force: true });
});

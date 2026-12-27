// Pi's own server with the plugin, in this process. It gets the plugin and the protocol alone, in a folder of their own.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import type { Browser } from "../../../hub/test/support/browser.ts";
import { post, type TestHub } from "../../../hub/test/support/hub.ts";
import { Connection } from "../../connection/connection.ts";

export type TestPi = {
	/** The plugin as it is installed. */
	readonly folder: string;
	readonly server: () => TestServer;
	readonly restart: () => Promise<void>;
	readonly stop: () => Promise<void>;
};

const packages = fileURLToPath(new URL("../../..", import.meta.url));

/** `beside`: the folders of other plugins. */
export async function startPi(beside: readonly string[] = []): Promise<TestPi> {
	const folder = mkdtempSync(join(tmpdir(), "gangway-plugin-"));
	const source = (path: string) => !/node_modules|\/test(\/|$)|package\.json$/.test(path.slice(packages.length));
	cpSync(join(packages, "plugin"), join(folder, "src"), { recursive: true, filter: source });
	cpSync(join(packages, "protocol"), join(folder, "protocol"), { recursive: true, filter: source });
	for (const file of ["plugin.json", "README.md"]) {
		cpSync(join(folder, "src", file), join(folder, file));
		rmSync(join(folder, "src", file));
	}
	// Tests approve at once, and don't wait as people do.
	const pairing = join(folder, "src", "connection", "pairing.ts");
	const asksEvery = "ASK_MS = 5_000";
	const text = readFileSync(pairing, "utf8");
	if (!text.includes(asksEvery)) throw new Error(`${pairing} no longer says ${asksEvery}`);
	writeFileSync(pairing, text.replace(asksEvery, "ASK_MS = 200"));
	let server = await testServer({ plugins: [folder, TEST_MODEL_PROVIDER, ...beside] }, BACKGROUND_CONTEXT);
	return {
		folder,
		server: () => server,
		restart: async () => {
			server = await server.restart(BACKGROUND_CONTEXT);
		},
		stop: async () => {
			await server.close(BACKGROUND_CONTEXT);
			rmSync(folder, { recursive: true, force: true });
		},
	};
}

/** Connects `pi` to `hub` as "Mac", approved by `owner`, and waits until it is online there. */
export const connectPi = (pi: TestPi, hub: TestHub, owner: Browser): Promise<void> =>
	pi.server().host.root(async (ctx) => {
		const connection = await ctx.get(Connection, {});
		await connection.connect({ hub: hub.settings.hub, name: "Mac" }, ctx);
		const now = connection.stands.value;
		if (now.kind !== "pairing") throw new Error(now.kind);
		await owner.ask(`${hub.settings.hub}/api/pairings/approve`, post({ code: now.code }));
		await online(pi);
	}, BACKGROUND_CONTEXT);

/** Resolves once `pi` is online at its hub. */
export const online = (pi: TestPi): Promise<void> =>
	pi.server().host.root(async (ctx) => {
		const { stands } = await ctx.get(Connection, {});
		const patience = withAbortSignal(AbortSignal.timeout(8_000), ctx);
		await until(stands, (now) => now.kind === "connected" && now.link === "online", patience);
	}, BACKGROUND_CONTEXT);

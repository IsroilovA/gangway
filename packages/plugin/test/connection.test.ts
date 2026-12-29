// The connection in a running Pi, before a real hub: what its owner does with it, and what goes wrong meanwhile.

import { readdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { person, owner as piOwner } from "@earendil-works/pi-roam/v1/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Browser } from "../../hub/test/support/browser.ts";
import { ownerBrowser, post, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { eventually } from "../../hub/test/support/scripted-host.ts";
import { Connection } from "../connection/connection.ts";
import { type ConnectionState, GangwayConnection } from "../contract.ts";
import { startPi, type TestPi } from "./support/pi.ts";

let hub: TestHub;
let owner: Browser;
let pi: TestPi;

beforeAll(async () => {
	pi = await startPi();
}, 60_000);
afterAll(() => pi.stop());
beforeEach(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
});
afterEach(async () => {
	await inPi(async (connection, ctx) => void (await connection.disconnect({}, ctx)));
	await hub.stop();
});

type Held = Reference<typeof Connection>;

const inPi = (act: (connection: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) =>
	pi.server().host.root(async (ctx) => act(await ctx.get(Connection, {}), ctx), BACKGROUND_CONTEXT);

const reaches = async (connection: Held, isIt: (now: ConnectionState) => boolean, ctx: Ctx<PiRoamPrincipal>) => {
	const patience = withAbortSignal(AbortSignal.timeout(8_000), ctx);
	return until(connection.stands, isIt, patience);
};
const online = (now: ConnectionState) => now.kind === "connected" && now.link === "online";

const approve = (code: string) => owner.ask(`${hub.settings.hub}/api/pairings/approve`, post({ code }));
const listed = async () => JSON.parse((await owner.ask(`${hub.settings.hub}/api/pis`)).body) as { online: boolean }[];

/** Asks to connect, and answers the code. */
async function ask(connection: Held, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	await connection.connect({ hub: hub.settings.hub, name: "Mac" }, ctx);
	const now = connection.stands.value;
	if (now.kind !== "pairing") throw new Error(`it is ${now.kind}`);
	return now.code;
}

async function connect(connection: Held, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	expect((await approve(await ask(connection, ctx))).status).toBe(204);
	await reaches(connection, online, ctx);
}

/** Takes the vault's keys away, as when a keychain is locked. Answers how to bring them back. */
function lockVault(): () => void {
	const beside = dirname(pi.server().dataDir);
	const keys = readdirSync(beside).filter((name) => name.includes(".secrets-key-"));
	expect(keys.length).toBeGreaterThan(0);
	for (const name of keys) renameSync(join(beside, name), join(beside, `away${name}`));
	return () => {
		for (const name of keys) renameSync(join(beside, `away${name}`), join(beside, name));
	};
}

describe("connecting", () => {
	it("goes by a code, lasts over a restart of the Pi, and ends here and at the hub", async () => {
		await inPi(connect);
		await pi.restart();
		await inPi(async (connection, ctx) => {
			await reaches(connection, online, ctx);
			await expect(connection.connect({ hub: hub.settings.hub, name: "Mac" }, ctx)).rejects.toThrow(
				"connected already",
			);
			await connection.disconnect({}, ctx);
			expect(connection.stands.value).toEqual({ kind: "none", failed: "no" });
			expect(await listed()).toEqual([]);
			await connect(connection, ctx);
		});
	});

	it("refuses what is no hub, and says which it is", async () => {
		await inPi(async (connection, ctx) => {
			const asked = (address: string, name = "Mac") => connection.connect({ hub: address, name }, ctx);
			await expect(asked("http://hub.example.com")).rejects.toThrow("no hub address");
			await expect(asked(hub.settings.hub, " ")).rejects.toThrow("no name");
			await expect(asked("http://127.0.0.1:9")).rejects.toThrow("unreachable");
			await expect(asked(`http://127.0.0.1:${pi.server().port}`)).rejects.toThrow("no-hub");
			expect(connection.stands.value).toEqual({ kind: "none", failed: "no" });
		});
	});

	it("given up is given up at the hub too", async () => {
		await inPi(async (connection, ctx) => {
			const code = await ask(connection, ctx);
			await connection.cancel({}, ctx);
			expect(connection.stands.value).toEqual({ kind: "none", failed: "no" });
			expect((await approve(code)).status).toBe(404);
		});
	});

	it("says so when the hub forgot the code", async () => {
		await inPi(async (connection, ctx) => {
			await ask(connection, ctx);
			await hub.restart();
			await reaches(connection, (now) => now.kind === "none" && now.failed === "expired", ctx);
		});
	});

	it("is the owner's: an Admin sees it and changes nothing", async () => {
		const server = pi.server();
		await server.host.root(async (ctx) => {
			const thing = await until(
				(await ctx.get(OneThing, { kind: GangwayConnection.name })).thing,
				(id) => id !== "",
				ctx,
			);
			const { workspace } = await until(
				(await ctx.get(Workspace, { workspace: PI_WORKSPACE })).info,
				(info) => info.present,
				ctx,
			);
			const as = async (who: PiRoamPrincipal) => {
				const client = await server.client(who, BACKGROUND_CONTEXT);
				return client.root(async (own) => {
					const held = await own.get(GangwayConnection.contract, { workspace, thing: thing as never });
					expect(held.connection?.value).toMatchObject({ kind: "none" });
					return held.cancel?.({}, own);
				}, BACKGROUND_CONTEXT);
			};
			const admin = await person(server, { name: "Ann", in: [workspace], role: "admin" }, BACKGROUND_CONTEXT);
			await expect(as(admin)).rejects.toThrow("only an owner may");
			expect(await as(await piOwner(server, BACKGROUND_CONTEXT))).toBeNull();
		}, BACKGROUND_CONTEXT);
	});

	it("disconnecting through the hub itself comes to its end, although whoever asked is gone with the link", async () => {
		await inPi(async (connection, ctx) => {
			await connect(connection, ctx);
			const page = new AbortController();
			const asked = connection.disconnect({}, withAbortSignal(page.signal, ctx)).catch(() => {});
			await reaches(connection, (now) => now.kind === "none", ctx);
			page.abort();
			await asked;
			await eventually(async () => (await listed()).length === 0);
		});
	});
});

describe("a vault that fails", () => {
	// A Pi that lost it once isn't as before.
	beforeEach(async () => {
		await pi.stop();
		pi = await startPi();
	});

	it("costs the link until it is back, and never the membership", async () => {
		await inPi(connect);
		const unlock = lockVault();
		await pi.restart();
		await inPi(async (connection, ctx) => {
			await reaches(connection, (now) => now.kind === "connected" && now.link === "offline", ctx);
		});
		unlock();
		await pi.restart();
		await inPi(async (connection, ctx) => void (await reaches(connection, online, ctx)));
		expect(await listed()).toHaveLength(1);
	});

	it("costs nothing while the link is there: it is asked once, however often the plugin needs the secret", async () => {
		await inPi(async (connection, ctx) => {
			await connect(connection, ctx);
			await reaches(connection, online, ctx);
			const unlock = lockVault();
			expect(await connection.membership({}, ctx)).toMatchObject({ hub: hub.settings.hub });
			unlock();
		});
	});

	it("right after the approval is told as what it is", async () => {
		await inPi(async (connection, ctx) => {
			await connect(connection, ctx);
			await connection.disconnect({}, ctx);
		});
		const unlock = lockVault();
		await pi.restart();
		await inPi(async (connection, ctx) => {
			await approve(await ask(connection, ctx));
			await reaches(connection, (now) => now.kind === "none" && now.failed === "notKept", ctx);
		});
		unlock();
	});
});

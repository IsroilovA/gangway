// Publishing in a running Pi, by a session's agent, at a real hub: what it can publish, what stays where it is, and
// what it is told.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type IdOf,
	PI_WORKSPACE,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner as piOwner, type TestHarness, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Browser } from "../../hub/test/support/browser.ts";
import { connectHost, ownerBrowser, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { publish as publishAs } from "../../hub/test/support/upload.ts";
import { PagesKind, PageTools } from "../pages/contract.ts";
import { connectPi, startPi, type TestPi } from "./support/pi.ts";

type PagesId = IdOf<typeof PagesKind>;

let hub: TestHub;
let owner: Browser;
let pi: TestPi;
let agent: TestHarness;
let folder: string;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	pi = await startPi();
	const machine = await pi.server().host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: ThisDevice.name });
		return thing.value as MachineId;
	}, context);
	const location = { machine, folder: tmpdir() as FolderPath };
	agent = await testHarness(pi.server(), { plugins: [pi.folder], location }, context);
}, 60_000);
afterAll(async () => {
	await agent?.close(context);
	await pi?.stop();
	await hub?.stop();
	if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
	if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
	folder = mkdtempSync(join(tmpdir(), "gangway-page-"));
});

const lay = (files: Readonly<Record<string, string>>) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(folder, path)), { recursive: true });
		writeFileSync(join(folder, path), text);
	}
};

/** What the agent's script answers, or the text of its failure. */
async function run(code: string): Promise<string> {
	agent.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	await agent.ask("Go on.", context);
	return agent.results().at(-1)?.text ?? "";
}
const TOOLS = "tools.gangway__pi__pages__";
const call = (tool: string, args: object = {}) => run(`return await ${TOOLS}${tool}(${JSON.stringify(args)})`);
const answer = async (tool: string, args: object = {}) => {
	const text = await call(tool, args);
	const start = text.indexOf("{");
	if (start === -1) throw new Error(text);
	return JSON.parse(text.slice(start));
};
const publish = (more: object = {}) => answer("publish", { path: folder, title: "Report", ...more });
const read = async (address: string) => new Browser(hub.port).ask(address);

describe("an agent", () => {
	it("is told to have the Pi connected first", async () => {
		lay({ "index.html": "x" });
		expect(await call("publish", { path: folder, title: "x" })).toContain("isn't connected to a hub");
		await connectPi(pi, hub, owner);
		await expect.poll(() => call("list"), { timeout: 10_000 }).toContain('"pages":[]');
	});

	it("publishes a folder, changes it behind the same link, and deletes it", async () => {
		lay({
			"index.html": "<h1>one</h1>",
			"img/a.svg": "<svg/>",
			"more/index.html": "more",
			".env": "KEY=1",
			".git/x": "",
		});
		const { published, leftOut } = await publish({ public: true });
		expect(published).toMatchObject({ title: "Report", public: true });
		expect(leftOut.toSorted()).toEqual([".env", ".git"]);
		expect((await read(`${published.address}/img/a.svg`)).body).toBe("<svg/>");
		expect((await read(`${published.address}/more/`)).body).toBe("more");
		expect((await read(`${published.address}/.env`)).status).toBe(404);

		lay({ "index.html": "<h1>two</h1>" });
		const again = await publish({ title: "Report 2", page: published.page });
		expect(again.published).toMatchObject({ page: published.page, address: published.address, public: true });
		expect((await read(published.address)).body).toBe("<h1>two</h1>");
		expect((await answer("list")).pages).toEqual([again.published]);

		await answer("delete", { page: published.page });
		expect((await read(published.address)).status).toBe(404);
		expect((await answer("list")).pages).toEqual([]);
	});

	it("gives a page a name, moves it to another, and is told which can't be had", async () => {
		lay({ "index.html": "x" });
		const { published } = await publish({ name: "report", public: true });
		expect(published).toMatchObject({ page: "report", address: hub.at("report") });
		const refusal = (name: string) => call("publish", { path: folder, title: "x", name });
		for (const name of ["Report", "a--b", "", "x".repeat(31)])
			expect(await refusal(name), name).toContain("at most 30 lowercase");
		for (const name of ["report", "www"]) expect(await refusal(name), name).toContain("taken or reserved");
		const moved = await publish({ page: "report", name: "report-may" });
		expect(moved.published).toMatchObject({ page: "report-may", address: hub.at("report-may"), public: true });
		expect((await answer("list")).pages).toEqual([moved.published]);
		await answer("delete", { page: "report-may" });
	});

	it("publishes privately unless it says otherwise, and one HTML file as a page", async () => {
		lay({ "report.html": "alone", "other.txt": "beside it" });
		const { published } = await answer("publish", { path: join(folder, "report.html"), title: "One" });
		expect(published).toMatchObject({ public: false });
		expect((await read(`${published.address}/index.html`)).status).toBe(401);
		expect((await owner.load(published.address)).body).toBe("alone");
		await answer("delete", { page: published.page });
	});

	it("has nothing to do with another Pi's pages", async () => {
		const other = await connectHost(hub, owner, "Other");
		const page = await publishAs(hub, other, { public: true });
		lay({ "index.html": "mine now" });
		expect((await answer("list")).pages).toEqual([]);
		expect(await call("publish", { path: folder, title: "x", page: page.page })).toContain("no such page");
		expect(await call("delete", { page: page.page })).toContain("no such page");
		expect(await call("delete", { page: "../../../other" })).toContain("no such page");
		expect((await read(page.address)).body).toBe("<h1>hello</h1>");
	});
});

describe("a folder", () => {
	const refused = async (path = folder) => call("publish", { path, title: "x" });

	it("isn't published with a link in it, wherever that leads", async () => {
		lay({ "index.html": "x", "sub/a.txt": "a" });
		symlinkSync("/etc/hosts", join(folder, "sub", "hosts"));
		expect(await refused()).toContain("sub/hosts is a symlink");
	});

	it("isn't published without a page to begin with, too large, or with names no link could have", async () => {
		expect(await refused(join(folder, "none"))).toMatch(/no such file|not found|ENOENT/i);
		lay({ "a.txt": "x" });
		expect(await refused()).toContain("no index.html");
		expect(await refused(join(folder, "a.txt"))).toContain("neither a folder nor an HTML file");
		lay({ "index.html": "x", "a\\b": "x" });
		expect(await refused()).toContain("rename it");
		rmSync(join(folder, "a\\b"));
		truncateSync(join(folder, "a.txt"), 51 * 1024 * 1024);
		expect(await refused()).toContain("a.txt is larger than 50 MB");
		rmSync(join(folder, "a.txt"));
		lay(Object.fromEntries(Array.from({ length: 1001 }, (_, at) => [`many/${at}`, ""])));
		expect(await refused()).toContain("more than 1000 files");
	});
});

describe("rule 11: publishing", () => {
	it("is for a session's own agents alone, and the hub's secret stays with the server", async () => {
		const server = pi.server();
		const hold = async (who: Parameters<typeof server.client>[0]) => {
			const client = await server.client(who, context);
			return client.root(
				async (own) => (await own.get(PageTools, { session: agent.session })).list({}, own),
				context,
			);
		};
		const other = "00000000-0000-7000-8000-000000000001" as typeof agent.session;
		for (const who of [{ kind: "worker", session: other } as const, await piOwner(server, context)])
			await expect(hold(who)).rejects.toThrow("own agents only");
		expect(await hold({ kind: "worker", session: agent.session })).toEqual({ pages: [] });
	});

	it("is gone where a person switched it off", async () => {
		const names = "return Object.keys(tools).filter((name) => name.startsWith('gangway')).join(' ')";
		const all = ["publish", "list", "delete", "make", "config", "switch"].map(
			(tool) => `gangway__pi__pages__${tool}`,
		);
		// Every tool the plugin gives: these three, and those of any set of agent tools.
		expect((await run(names)).match(/gangway\w+/g)?.toSorted()).toEqual(all.toSorted());
		const server = pi.server();
		const thing = await server.host.root(
			async (ctx) => (await ctx.get(OneThing, { kind: PagesKind.name })).thing.value as PagesId,
			context,
		);
		const client = await server.client(await piOwner(server, context), context);
		await client.root(async (ctx) => {
			const switches = await ctx.get(PagesKind.contract, { workspace: PI_WORKSPACE, thing });
			const edit = withTicks(switches, "edit");
			if (edit === undefined) throw new Error("not the owner's to switch");
			await edit.switchTool({ tool: "publish", on: false }, ctx);
		}, context);
		await expect.poll(() => run(names), { timeout: 10_000 }).not.toContain("pages__publish");
		expect(await run(names)).toContain("pages__list");
		lay({ "index.html": "x" });
		expect(await call("publish", { path: folder, title: "x" })).toContain("does not exist");
	});
});

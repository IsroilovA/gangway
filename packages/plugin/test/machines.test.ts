// Computers in a running Pi, with a real hub and a real pi-env: how Pi's machines follow the hub's list, and what an
// agent may do there, for how long.

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { connect as connectTo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	PI_WORKSPACE,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import {
	builtInPlugin,
	owner as piOwner,
	type TestHarness,
	testHarness,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMachine, type LocalMachine } from "../../../scripts/local/machine.ts";
import type { Browser } from "../../hub/test/support/browser.ts";
import { ownerBrowser, post, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { eventually } from "../../hub/test/support/scripted-host.ts";
import { Connection } from "../connection/connection.ts";
import { GangwayMachine, type GangwayMachineId, MachineWay } from "../machines/contract.ts";
import { MachineList } from "../machines/list.ts";
import { connectPi, startPi, type TestPi } from "./support/pi.ts";

let hub: TestHub;
let owner: Browser;
let pi: TestPi;
let computer: LocalMachine;
let machine: GangwayMachineId;
let agent: TestHarness;

const url = (path: string) => `${hub.settings.hub}${path}`;
const root = <T>(act: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => pi.server().host.root(act, context);
const atHub = async () =>
	JSON.parse((await owner.ask(url("/api/computers"))).body) as { id: string; name: string; online: boolean }[];
const nameInPi = () => root(async (ctx) => (await ctx.get(Things, {})).nameOf({ thing: machine }, ctx));

const ids = () => root(async (ctx) => (await ctx.get(MachineList, {})).ids.value);

/** The machine Pi made of the only computer at the hub, once it is there. */
async function followed(): Promise<GangwayMachineId> {
	let found: GangwayMachineId | undefined;
	await eventually(async () => {
		found = Object.keys(await ids())[0] as GangwayMachineId | undefined;
		return found !== undefined;
	});
	return found as GangwayMachineId;
}

/** What `command` prints where the agent works, run as its tools run it, or why it doesn't run. */
async function run(command: string): Promise<string> {
	const location = { machine: machine as MachineId, folder: computer.home as FolderPath };
	try {
		const env = await (await agent.harness(context)).env(location, context);
		if (env === undefined) return "no machine";
		let printed = "";
		const onOutput = (text: string) => {
			printed += text;
		};
		const ran = await env.exec(command, { onOutput }, context);
		return ran.ok ? printed : `failed: ${ran.error.message}`;
	} catch (error) {
		return `failed: ${String(error)}`;
	}
}

/** What the server gives the agent's worker to get to the machine with. */
const wayThere = () =>
	agent.host.root(
		async (ctx) => (await ctx.get(MachineWay, { workspace: agent.workspace, machine })).way(ctx),
		context,
	);

/** The machine as Pi's server reaches it. */
const reach = (): Promise<MachineHost | undefined> =>
	root(async (ctx) => {
		const keep = await pi.server().host.registry(MachineConnections, ctx);
		return keep.value.reach(machine as MachineId, GangwayMachine.name, ctx);
	});
const isRunning = (command: string) => spawnSync("pgrep", ["-f", command]).status === 0;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	pi = await startPi();
	const { command } = JSON.parse((await owner.ask(url("/api/computers/command"), post())).body);
	computer = await addMachine(command);
	await connectPi(pi, hub, owner);
	machine = await followed();
	const location = { machine: machine as MachineId, folder: computer.home as FolderPath };
	agent = await testHarness(pi.server(), { plugins: [pi.folder, builtInPlugin("environments")], location }, context);
}, 60_000);
afterAll(async () => {
	await agent?.close(context);
	await pi?.stop();
	await computer?.remove();
	await hub?.stop();
});

describe("an agent", () => {
	it("works on the computer, in its folder", async () => {
		expect(await run("pwd; echo $((40+2)) > made.txt; cat made.txt")).toContain(`${computer.home}\n42`);
		expect(readdirSync(computer.home)).toContain("made.txt");
	});

	it("never gets the hub's secret, nor a way for another one", async () => {
		const joined = await root(async (ctx) => (await ctx.get(Connection, {})).membership({}, ctx));
		const way = await wayThere();
		expect(JSON.stringify(way)).not.toContain(joined?.secret);
		// Someone who may do everything in this Pi is no agent of a session's.
		const page = await pi.server().client(await piOwner(pi.server(), context), context);
		await expect(
			page.root(async (ctx) => (await ctx.get(MachineWay, { workspace: PI_WORKSPACE, machine })).way(ctx), context),
		).rejects.toThrow();
	});

	it("rule 6: is stopped as soon as it may no longer work there, and can go on once it may", async () => {
		const things = await root((ctx) => thingsStore(pi.server().host, ctx));
		const show = (shown: boolean) =>
			things.setSwitch({ workspace: agent.workspace, item: { kind: "thing", thing: machine }, shown }, context);
		const running = run("sleep 611; echo never");
		await expect.poll(() => isRunning("sleep 611"), { timeout: 5_000 }).toBe(true);
		await show(false);
		await expect.poll(() => isRunning("sleep 611"), { timeout: 5_000 }).toBe(false);
		expect(await running).not.toContain("never");
		// A ticket alone is good for nothing.
		const { socket, ticket } = await wayThere();
		const client = connectTo(socket);
		let said = "";
		client.on("data", (bytes) => {
			said += bytes;
		});
		client.write(`${ticket} ab\n`);
		await new Promise((resolve) => client.on("close", resolve));
		expect(said).toBe("");
		await show(true);
		await expect.poll(() => run("echo again"), { timeout: 10_000 }).toContain("again");
	});
});

describe("the list", () => {
	it("follows a new name at the hub", async () => {
		const [{ id = "" } = {}] = await atHub();
		await owner.ask(url(`/api/hosts/${id}`), { ...post({ name: "Workshop" }), method: "PUT" });
		await expect.poll(nameInPi).toBe("Workshop");
	});

	it("puts back what is changed in Pi", async () => {
		await root(async (ctx) => (await ctx.get(Things, {})).rename({ thing: machine, name: "Mine" }, ctx));
		await expect.poll(nameInPi).toBe("Workshop");
		await root(async (ctx) => (await ctx.get(Things, {})).remove({ thing: machine }, ctx));
		await expect.poll(nameInPi).toBe("Workshop");
		expect(Object.keys(await ids())).toEqual([machine]);
	});

	it("changes nothing while the hub is away, and has what it missed once that is back", async () => {
		await hub.restart(async () => {
			await new Promise((resolve) => setTimeout(resolve, 1_500));
			expect(await nameInPi()).toBe("Workshop");
			const database = new DatabaseSync(join(hub.settings.dataFolder, "hub.sqlite"));
			database.exec("UPDATE hosts SET name = 'Barn' WHERE kind = 'machine'");
			database.close();
		});
		await expect.poll(nameInPi, { timeout: 15_000 }).toBe("Barn");
		await expect.poll(async () => (await atHub())[0]?.online, { timeout: 15_000 }).toBe(true);
		await expect.poll(() => run("echo back"), { timeout: 20_000 }).toContain("back");
	}, 40_000);

	it("is empty once this Pi is disconnected, and has the same machine once it is connected again", async () => {
		await root(async (ctx) => (await ctx.get(Connection, {})).disconnect({}, ctx));
		await expect.poll(nameInPi, { timeout: 15_000 }).toBeNull();
		await connectPi(pi, hub, owner);
		expect(await followed()).toBe(machine);
		expect(await ids()).toEqual({ [machine]: (await atHub())[0]?.id });
		await expect.poll(() => run("echo the same"), { timeout: 20_000 }).toContain("the same");
	}, 60_000);
});

describe("its dev servers", () => {
	const carrier = () =>
		root(async (ctx) => {
			const carriers = await pi.server().host.registry(ForwardCarriers, ctx);
			const found = carriers.value.get(GangwayMachine.name)?.value;
			if (found === undefined) throw new Error("no carrier");
			return found;
		});

	it("have one address for each port, which pi-env keeps, and none is public", async () => {
		const on = await carrier();
		const { person } = await piOwner(pi.server(), context);
		const opened = { kind: "person", person } as const;
		const id = machine as MachineId;
		const first = await on.open(id, { port: 5173, name: "Shop", opened }, context);
		expect(first).toMatchObject({ port: 5173, name: "Shop", public: false, publicUrl: null, opened });
		expect(first.url).toMatch(/^http:\/\/fwd--[a-z0-9-]+--[a-z0-9]+\.localhost:\d+$/);
		expect(await on.open(id, { port: 5173, opened }, context)).toEqual(first);
		await expect(on.open(id, { port: 5174, public: true, opened }, context)).rejects.toThrow("no public");
		await expect(on.setPublic(id, { forward: first.forward, public: true }, context)).rejects.toThrow("no public");
		expect((await on.read(id, context)).forwards).toEqual([first]);
		await on.close(id, first.forward, context);
		expect((await on.read(id, context)).forwards).toEqual([]);
	});
});

describe("rule 6: a computer that is removed", () => {
	it("leaves Pi, and nothing reaches it any more", async () => {
		expect(await reach()).toBeDefined();
		const [{ id = "" } = {}] = await atHub();
		await owner.ask(url(`/api/hosts/${id}`), { method: "DELETE" });
		expect(await run("echo gone")).toMatch(/^(failed|no machine)/);
		await expect.poll(nameInPi, { timeout: 15_000 }).toBeNull();
		await expect
			.poll(async () => JSON.parse(await computer.piEnv("status")).relay?.relay, { timeout: 15_000 })
			.toBe("revoked");
	}, 40_000);
});

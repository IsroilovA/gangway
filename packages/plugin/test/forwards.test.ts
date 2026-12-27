// Who carries the dev servers of this Pi's own computer: we do at a hub, unless another plugin does.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, PublicAddresses } from "@earendil-works/pi-roam/v1/server";
import { ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ownerBrowser, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { eventually } from "../../hub/test/support/scripted-host.ts";
import { connectPi, startPi, type TestPi } from "./support/pi.ts";

/** In Radius's place, since that needs an account. It carries until someone closes a forward. */
const OTHER = `
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
const ready = { status: { kind: "ready" }, forwards: [] };
const problem = { message: { namespace: "test.other", key: "off", params: [] }, details: "off" };
const off = { status: { kind: "unavailable", problem }, forwards: [] };
let now = ready;
const observers = new Set();
export default defineFacet((_host, self) => {
	self.contribute(ForwardCarriers, [{
		kind: ThisDevice.name,
		follow: async (_machine, observer) => (observers.add(observer), { value: now, detach: () => observers.delete(observer) }),
		read: async () => now,
		open: async () => { throw new Error("the other's"); },
		setPublic: async () => { throw new Error("the other's"); },
		close: async (_machine, _forward, context) => {
			now = now === ready ? off : ready;
			for (const observer of observers)
				observer.advance({ kind: "value", value: now, ops: [["r", now]], retired: false }, context);
		},
	}]);
});
`;

let hub: TestHub;
let pi: TestPi;
let folder: string;

beforeAll(async () => {
	folder = mkdtempSync(join(tmpdir(), "gangway-other-"));
	// Behind ours in Pi's order, and before Pi's own.
	const other = join(folder, "p-other");
	mkdirSync(other);
	writeFileSync(
		join(other, "plugin.json"),
		JSON.stringify({ name: "test.other", version: "1.0.0", title: "Other", description: "Carries." }),
	);
	writeFileSync(join(other, "server.ts"), OTHER);
	hub = await testHub();
	pi = await startPi([other]);
}, 60_000);
afterAll(async () => {
	await pi?.stop();
	await hub?.stop();
	rmSync(folder, { recursive: true, force: true });
});

it("steps aside while another plugin carries them, and does it when that one can't", async () => {
	const owner = await ownerBrowser(hub);
	const { host } = pi.server();
	const carriers = await host.registry(ForwardCarriers, context);
	/** Where this Pi's invite links start, if we say it. */
	const links = async () => (await host.registry(PublicAddresses, context)).value;
	const carrier = () => {
		const found = carriers.value.get(ThisDevice.name)?.value;
		if (found === undefined) throw new Error("no carrier");
		return found;
	};
	const other = carrier();
	const machine = await host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
		context,
	);
	await connectPi(pi, hub, owner);
	await new Promise((resolve) => setTimeout(resolve, 500));
	expect(carrier()).toBe(other);
	expect(await links()).toEqual([]);
	await other.close(machine, "x" as never, context);
	await eventually(() => carrier() !== other);
	expect(await carrier().read(machine, context)).toMatchObject({ status: { kind: "ready" } });
	const base = hub.at("mac");
	expect(await links()).toEqual([{ kind: "relay", base, joinUrl: `${base}/_pi-roam/invite` }]);
	await other.close(machine, "x" as never, context);
	await eventually(() => carrier() === other);
	expect(await links()).toEqual([]);
});

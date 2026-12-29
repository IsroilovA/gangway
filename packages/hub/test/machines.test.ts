// Computers at the hub: how one is added, what its credential is good for, whose they are, and what ends what is open.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	guestsPath,
	HOST_PROTOCOL,
	hostPath,
	linkPath,
	MACHINE_PROTOCOL,
	machinePath,
	PI_ENV_LINK,
	pagesPath,
} from "@gangway/protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { CODE_MS, Codes } from "../src/features/machines/codes.ts";
import { scriptFor } from "../src/features/machines/script.ts";
import { Browser } from "./support/browser.ts";
import {
	addComputer as addComputerAt,
	codeOf as codeAt,
	connectHost,
	enroll as enrollAt,
	form as formOf,
	onceGivenUp,
	openBoth,
	ownerBrowser,
	post,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
} from "./support/hub.ts";
import { closed, eventually, opened, ScriptedHost } from "./support/scripted-host.ts";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let computer: ScriptedHost;

const url = (path: string) => `${hub.settings.hub}${path}`;
const hubHost = () => new URL(hub.settings.hub).host;
const id = (): string => crypto.randomUUID();
const codeOf = () => codeAt(hub, owner);
const form = (path: string, fields: Readonly<Record<string, string>>, from = new Browser(hub.port)) =>
	from.ask(url(path), formOf(fields));
const enroll = (code: string, server_id = id(), name = "Attic") => enrollAt(hub, code, server_id, name);
const listed = async () =>
	JSON.parse((await owner.ask(url("/api/computers"))).body) as { id: string; name: string; online: boolean }[];

const addComputer = (name?: string) => addComputerAt(hub, owner, name);

/** A Pi's channel to a machine, as the plugin opens it. */
const dial = (pi: ScriptedHost, machine: string, secret = pi.secret) =>
	new WebSocket(`ws://127.0.0.1:${hub.port}${machinePath(pi.id, machine)}`, MACHINE_PROTOCOL, {
		headers: { host: new URL(hub.settings.hub).host, authorization: `Bearer ${secret}` },
	});

/** Such a channel, open on both sides. */
async function session(pi: ScriptedHost, machine: ScriptedHost) {
	const before = machine.asMachine.length;
	const near = dial(pi, machine.id);
	await eventually(() => machine.asMachine.length > before);
	const told = machine.asMachine.at(-1);
	const far = await machine.pair(told?.connection_id ?? "");
	await opened(near);
	return { near, far, told };
}

beforeAll(async () => {
	const port = await freePort();
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, {
		bob: { sub: "1", email: "bob@example.com", email_verified: true },
	});
	hub = await testHub({
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one",
		...providerEnv("one", provider.discoveryUrl),
	});
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	await mac.connect();
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});
beforeEach(async () => {
	computer = await addComputer();
});
afterEach(async () => {
	for (const { id } of await listed()) await owner.ask(url(`/api/hosts/${id}`), { method: "DELETE" });
});

describe("adding a computer", () => {
	it("gives pi-env all it needs, under the id it gave itself", async () => {
		const own = id();
		const answer = await enroll(await codeOf(), own, "  Bob's\u0000 NAS ");
		expect(answer.status).toBe(200);
		expect(JSON.parse(answer.body)).toMatchObject({
			server_id: own,
			token_type: "Bearer",
			principal_id: "owner",
			organization_id: "gangway",
			public_origin: hub.at("bobs-nas"),
		});
		expect(await listed()).toContainEqual({ id: own, name: "Bob's NAS", online: false });
	});

	it("rule 7: takes a code once, and only one it gave", async () => {
		const code = await codeOf();
		expect((await enroll(code)).status).toBe(200);
		for (const wrong of [code, "", "x".repeat(43)]) {
			const answer = await enroll(wrong);
			expect(answer.status).toBe(400);
			expect(JSON.parse(answer.body)).toEqual({ error: "invalid_grant" });
		}
	});

	it("rule 7: takes a code for a quarter of an hour, and keeps few", () => {
		const codes = new Codes();
		const first = codes.give(0).code;
		expect(codes.use(codes.give(1).code, CODE_MS)).toBe(true);
		expect(codes.use(first, CODE_MS)).toBe(false);
		const oldest = codes.give(2).code;
		for (let more = 0; more < 20; more++) codes.give(3);
		expect(codes.use(oldest, 4)).toBe(false);
	});

	it("rule 7: lets nobody try codes for long", async () => {
		const guesser = new Browser(hub.port);
		const fields = {
			grant_type: "urn:radius:params:oauth:grant-type:enrollment_code",
			code: "guess",
			server_id: id(),
		};
		const answers = await Promise.all(Array.from({ length: 40 }, () => form("/v1/oauth/token", fields, guesser)));
		expect(answers.filter(({ status }) => status === 429).length).toBeGreaterThan(0);
		expect((await form("/v1/oauth/token", { grant_type: "password" })).status).toBe(400);
	});

	it("rule 2: is the owner's alone", async () => {
		const stranger = new Browser(hub.port);
		expect((await stranger.ask(url("/api/computers"))).status).toBe(401);
		expect((await stranger.ask(url("/api/computers/command"), post())).status).toBe(401);
		expect((await stranger.load(url("/computers"))).url).toContain("/interaction/");
	});

	it("again on the same computer keeps it the same one, with a new credential", async () => {
		const again = JSON.parse((await enroll(await codeOf(), computer.id, "Other")).body);
		expect(again.server_id).toBe(computer.id);
		// Rule 6: whoever has the old one is out at once, and not only the next time.
		expect(await closed(computer.link)).toBe(1008);
		expect(await listed()).toEqual([expect.objectContaining({ id: computer.id, name: "Attic" })]);
		await expect(new ScriptedHost(hub.port, hubHost(), computer.id, computer.secret).connect()).rejects.toThrow(
			"401",
		);
		await new ScriptedHost(hub.port, hubHost(), computer.id, again.access_token).connect({ protocol: PI_ENV_LINK });
	});

	it("never takes a Pi's place, and the code is still good for another id", async () => {
		const code = await codeOf();
		expect(JSON.parse((await enroll(code, mac.id)).body)).toEqual({ error: "server_id_claimed" });
		expect((await enroll(code)).status).toBe(200);
		expect((await enroll(await codeOf(), "../x")).status).toBe(400);
	});

	it("comes with the script and pi-env, without a sign-in, and nothing else by that way", async () => {
		const anyone = new Browser(hub.port);
		const script = await anyone.ask(url("/add-computer.sh"));
		expect(script.body).toContain(`gateway='http://localhost:${hub.port}'`);
		expect((await anyone.ask(url("/pi-env/linux-x64"))).headers["content-length"]).toMatch(/^\d{7,}$/);
		for (const system of ["windows-x64", "%2e%2e%2fsecret", "linux-x65"])
			expect((await anyone.ask(url(`/pi-env/${system}`))).status, system).toBe(404);
	});
});

describe("the script", () => {
	let home: string;
	beforeEach(() => {
		home = mkdtempSync(join(tmpdir(), "gangway-home-"));
	});
	afterEach(() => rmSync(home, { recursive: true, force: true }));

	/** Runs `source` in a home of its own, as `curl … | sh` does. */
	const start = (source: string, code: string, ...args: string[]) => {
		const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", GANGWAY_CODE: code };
		// A group of its own, as a terminal gives it: Ctrl-C goes to all of it.
		const child = spawn("sh", ["-s", "--", ...args], { env, cwd: home, detached: true });
		child.stdin.end(source);
		let said = "";
		for (const out of [child.stdout, child.stderr])
			out.on("data", (bytes) => {
				said += bytes;
			});
		const ended = new Promise<{ status: number | null; said: string }>((resolve) =>
			child.on("close", (status) => resolve({ status, said })),
		);
		return { child, ended, said: () => said };
	};
	const isOnline = async () => (await listed()).some(({ id, online }) => online && id !== computer.id);
	/** The folder of the pi-env that runs in the group of `leader`: other tests have some at the same time. */
	const agentOf = (leader = 0) =>
		spawnSync("ps", ["-axww", "-o", "pgid=,command="], { encoding: "utf8" })
			.stdout.split("\n")
			.map((line) => /^ *(\d+) (\/.*)\/pi-env agent --state \2\/state$/.exec(line))
			.find((found) => Number(found?.[1]) === leader)?.[2];

	it("of a hub on this computer installs nothing, and leaves nothing after Ctrl-C", async () => {
		const { body } = await new Browser(hub.port).ask(url("/add-computer.sh"));
		expect(body).not.toMatch(/pi-env" install|enroll install|service/);
		const { child, ended, said } = start(body, await codeOf());
		await eventually(isOnline);
		await eventually(() => said().includes("until you press Ctrl-C"));
		const folder = agentOf(child.pid) ?? "";
		expect(existsSync(folder)).toBe(true);
		process.kill(-(child.pid ?? 0), "SIGINT");
		expect((await ended).status).toBe(0);
		expect(existsSync(folder)).toBe(false);
		expect(readdirSync(home)).toEqual([]);
		expect(agentOf(child.pid)).toBeUndefined();
		await eventually(async () => !(await isOnline()));
	});

	it("of any other hub installs pi-env in a folder of its own", async () => {
		// `--no-service`: a test leaves none behind.
		const source = scriptFor(`http://localhost:${hub.port}`, false);
		const { status, said } = await start(source, await codeOf(), "--no-service").ended;
		expect(said).toContain("Added to the hub");
		expect(status).toBe(0);
		expect(readdirSync(home)).toEqual([".gangway"]);
		expect(existsSync(join(home, ".gangway", "pi-env", "bin", "pi-env"))).toBe(true);
		expect(scriptFor("https://hub.example.com")).toBe(scriptFor("https://hub.example.com", false));
	});

	it("takes no computer from another hub, and says how to leave that one", async () => {
		const folder = join(home, ".gangway", "pi-env");
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "agent.json"), '{"gateway": "https://hub.example.com"}');
		const source = scriptFor(`http://localhost:${hub.port}`, false);
		const { status, said } = await start(source, await codeOf(), "--no-service").ended;
		expect(status).toBe(1);
		expect(said).toContain("belongs to another hub");
		expect(said).toContain("uninstall --state");
		expect(readFileSync(join(folder, "agent.json"), "utf8")).toContain("hub.example.com");
	});

	it("says so when the code is missing, or was used", async () => {
		const source = scriptFor(`http://localhost:${hub.port}`);
		expect((await start(source, "").ended).said).toContain("the code is missing");
		const used = await start(source, "used").ended;
		expect(used).toMatchObject({ status: 1, said: expect.stringContaining("Codes work once") });
	});
});

describe("a computer's credential", () => {
	it("is renewed as the same one, for as long as the computer is here", async () => {
		const renew = () => form("/v1/oauth/token", { grant_type: "refresh_token", refresh_token: computer.secret });
		expect(JSON.parse((await renew()).body)).toMatchObject({ access_token: computer.secret, server_id: computer.id });
		await owner.ask(url(`/api/hosts/${computer.id}`), { method: "DELETE" });
		expect(JSON.parse((await renew()).body)).toEqual({ error: "invalid_grant" });
	});

	it("removes this computer and no Pi, when it is taken off there", async () => {
		expect((await form("/v1/oauth/revoke", { token: mac.secret })).status).toBe(200);
		expect((await form("/v1/oauth/token", { grant_type: "refresh_token", refresh_token: mac.secret })).status).toBe(
			400,
		);
		expect(await mac.report(["bob@example.com"])).toBe(204);
		const ended = closed(computer.link);
		expect((await form("/v1/oauth/revoke", { token: computer.secret })).status).toBe(200);
		expect(await ended).toBe(1008);
		expect(await listed()).toEqual([]);
	});

	it("rule 2: connects it and opens nothing else", async () => {
		const attic = await addComputer("Cellar");
		const as = { authorization: `Bearer ${computer.secret}` };
		const anyone = new Browser(hub.port);
		for (const path of [pagesPath(mac.id), pagesPath(computer.id)])
			expect((await anyone.ask(url(path), { headers: as })).status, path).toBe(403);
		expect(await computer.report(["bob@example.com"])).toBe(403);
		expect(
			(await anyone.ask(url(guestsPath(mac.id)), { ...post({ guests: [] }), method: "PUT", headers: as })).status,
		).toBe(403);
		expect((await anyone.ask(url(hostPath(attic.id)), { method: "DELETE", headers: as })).status).toBe(403);
		for (const other of [mac.id, attic.id]) await expect(opened(dial(computer, other)), other).rejects.toThrow("403");
		await expect(opened(dial(mac, attic.id, computer.secret))).rejects.toThrow("403");
		await expect(
			opened(
				new WebSocket(`ws://127.0.0.1:${hub.port}${linkPath(attic.id)}`, PI_ENV_LINK, {
					headers: { ...as, host: hubHost() },
				}),
			),
		).rejects.toThrow("403");
	});
});

describe("a Pi's way to a computer", () => {
	it("is a channel for its owner, without a browser's words, and passes bytes both ways", async () => {
		const { near, far, told } = await session(mac, computer);
		expect(told).toEqual({
			version: 2,
			type: "connection_open",
			connection_id: expect.any(String),
			kind: "ws",
			principal: { kind: "user", id: "owner", organization_id: "gangway" },
		});
		const heard = new Promise((resolve) => far.once("message", (data, binary) => resolve([String(data), binary])));
		near.send("head");
		expect(await heard).toEqual(["head", false]);
		const back = new Promise((resolve) => near.once("message", (data, binary) => resolve([String(data), binary])));
		far.send(Buffer.from("bytes"));
		expect(await back).toEqual(["bytes", true]);
		const ended = closed(far);
		near.close();
		await ended;
	});

	it("rule 10: leads to computers alone, that are there and online", async () => {
		const vps = await connectHost(hub, owner, "VPS");
		await vps.connect();
		await expect(opened(dial(mac, vps.id))).rejects.toThrow("404");
		await expect(opened(dial(mac, id()))).rejects.toThrow("404");
		await expect(opened(dial(mac, computer.id, "nobody's"))).rejects.toThrow("401");
		computer.link.close();
		await eventually(async () => (await listed())[0]?.online === false);
		await onceGivenUp(() => expect(opened(dial(mac, computer.id))).rejects.toThrow("503"));
	});

	it("rule 6: ends when the computer is removed", async () => {
		const { near, far } = await session(mac, computer);
		const ends = [closed(near), closed(far)];
		await owner.ask(url(`/api/hosts/${computer.id}`), { method: "DELETE" });
		await Promise.all(ends);
	});

	it("rule 6: ends at once when the Pi is removed, and leaves the other Pi's alone", async () => {
		const vps = await connectHost(hub, owner, "VPS");
		const [theirs, others] = [await session(vps, computer), await session(mac, computer)];
		const ends = [closed(theirs.near), closed(theirs.far)];
		await owner.ask(url(`/api/hosts/${vps.id}`), { method: "DELETE" });
		// Sooner than the hub looks by itself.
		await Promise.race([
			Promise.all(ends),
			new Promise((_, late) => setTimeout(late, 1_000, new Error("still open"))),
		]);
		expect([others.near.readyState, others.far.readyState]).toEqual([WebSocket.OPEN, WebSocket.OPEN]);
	});
});

describe("the list a Pi is told", () => {
	/** Every list `host` was told, by the names in it. */
	const toldTo = (host: ScriptedHost) =>
		host.heard.flatMap((heard) => (heard.type === "machines" ? [heard.machines.map(({ name }) => name)] : []));
	const rename = (host: ScriptedHost, name: string) =>
		owner.ask(url(`/api/hosts/${host.id}`), { ...post({ name }), method: "PUT" });

	it("comes whole with the link and after each change, without a question", async () => {
		const vps = await connectHost(hub, owner, "VPS");
		await vps.connect();
		await eventually(() => toldTo(vps).length === 1);
		const [first] = vps.heard;
		expect(first).toEqual({ version: 2, type: "machines", machines: [{ id: computer.id, name: "Attic" }] });
		const cellar = await addComputer("Cellar");
		await rename(cellar, "Den");
		await owner.ask(url(`/api/hosts/${cellar.id}`), { method: "DELETE" });
		await eventually(() => toldTo(vps).length === 4);
		expect(toldTo(vps)).toEqual([["Attic"], ["Attic", "Cellar"], ["Attic", "Den"], ["Attic"]]);
		await owner.ask(url(`/api/hosts/${vps.id}`), { method: "DELETE" });
	});

	it("is mended by the next link, whatever was missed", async () => {
		mac.link.terminate();
		await rename(computer, "Loft");
		mac.heard.length = 0;
		await mac.connect();
		await eventually(() => toldTo(mac).length === 1);
		expect(toldTo(mac)).toEqual([["Loft"]]);
	});

	it("rule 2: is told to no computer, not even to one that says it is a Pi", async () => {
		const cellar = await addComputer("Cellar");
		await computer.connect({ protocol: HOST_PROTOCOL });
		await rename(cellar, "Den");
		await eventually(() => toldTo(mac).some((names) => names.includes("Den")));
		for (const host of [computer, cellar]) {
			expect(host.heard).toEqual([]);
			expect(host.asMachine).toEqual([]);
		}
	});
});

describe("a guest", () => {
	it("rule 10: never sees a computer, nor opens anything of it", async () => {
		await mac.report(["bob@example.com"]);
		const bob = new Browser(hub.port);
		await signInAt(hub, bob, "one", "bob");
		for (const path of ["/api/computers", "/api/me"]) {
			const answer = await bob.ask(url(path));
			expect(answer.body, path).not.toMatch(/Attic|computers/);
		}
		expect((await bob.ask(url("/api/computers/command"), post())).status).toBe(403);
		expect((await bob.ask(url(`/api/hosts/${computer.id}`), { method: "DELETE" })).status).toBe(403);
		expect((await bob.load(hub.at("fwd--attic--abc"))).body).toContain("Nothing here");
		expect((await bob.load(hub.at("fwd--mac--abc"))).body).toContain("Nothing here");
		expect((await bob.ask(url("/api/pis"))).body).not.toContain("Attic");
	});
});

describe("a computer that misbehaves", () => {
	it("rule 9: loses its link over a broken protocol, with all that is open on it", async () => {
		const { near } = await session(mac, computer);
		const ends = [closed(near), closed(computer.link)];
		computer.link.send("{nonsense");
		expect((await Promise.all(ends))[1]).toBe(1002);
		await computer.connect({ protocol: PI_ENV_LINK });
		await session(mac, computer);
	});

	it("rule 9: that never answers costs a Pi a quarter of a minute, and no more", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		try {
			const near = dial(mac, computer.id);
			await eventually(() => computer.asMachine.length > 0);
			const refused = expect(opened(near)).rejects.toThrow("504");
			vi.advanceTimersByTime(15_000);
			await refused;
		} finally {
			vi.useRealTimers();
		}
	});

	it("rule 8: can't pair its socket with another computer's channel", async () => {
		const cellar = await addComputer("Cellar");
		const near = dial(mac, computer.id);
		await eventually(() => computer.asMachine.length > 0);
		const channel = computer.asMachine.at(-1)?.connection_id ?? "";
		await expect(cellar.pair(channel)).rejects.toThrow("404");
		near.on("error", () => {});
		near.terminate();
	});

	it("rule 8: leaves no secret in the hub's log", async () => {
		await enroll("wrong");
		computer.link.send("{nonsense");
		await closed(computer.link);
		expect(hub.logged.join("\n")).not.toContain(computer.secret);
	});
});

describe("a dev server's address", () => {
	/** The owner opens the computer's dev server `abc`. */
	const openDevServer = async () => {
		const loading = owner.load(hub.at("fwd--attic--abc"));
		const { connection_id: channel } = await computer.opened("/");
		computer.answer(channel);
		computer.end(channel);
		await loading;
	};

	it("has its owner come in as at a Pi, and names it to the computer", async () => {
		const at = hub.at("fwd--attic--abc");
		const loading = owner.load(`${at}/page?x=1`);
		const told = await computer.opened("/page?x=1");
		expect(told).toMatchObject({ forward: "abc", public_origin: at, kind: "http" });
		computer.answer(told.connection_id, 200, [
			["set-cookie", "mine=1; Domain=localhost"],
			["set-cookie", "__Host-visit=planted; Path=/; Secure"],
		]);
		computer.end(told.connection_id);
		expect((await loading).headers["set-cookie"]).toEqual(["mine=1"]);
		const again = owner.ask(`${at}/again`);
		const second = await computer.opened("/again");
		expect(second.request.headers.filter(([name]) => name.toLowerCase() === "cookie")).toEqual([
			["cookie", "mine=1"],
		]);
		computer.answer(second.connection_id);
		computer.end(second.connection_id);
		expect((await again).status).toBe(200);
	});

	it("rule 3: has a visit of its own, that opens neither the Pi nor another one", async () => {
		await openDevServer();
		const here = owner.cookies.get(new URL(hub.at("fwd--attic--abc")).host);
		for (const other of ["mac", "fwd--attic--abd", "fwd--mac--abc"]) {
			const thief = new Browser(hub.port);
			thief.cookies.set(new URL(hub.at(other)).host, new Map(here));
			expect((await thief.ask(`${hub.at(other)}/x`)).status, other).toBe(401);
		}
	});

	it("rule 4: answers only its own pages, for sockets too", async () => {
		const at = hub.at("fwd--attic--abc");
		for (const from of [hub.at("fwd--attic--abd"), hub.at("mac"), "https://evil.example"]) {
			expect((await owner.ask(`${at}/x`, { headers: { origin: from } })).status, from).toBe(403);
			await expect(opened(owner.socket(`${at}/x`, [], from)), from).rejects.toThrow("403");
		}
		expect((await owner.ask(`${at}/x`, { headers: { "sec-fetch-site": "same-site" } })).status).toBe(403);
	});

	it("has no service worker, which could pass on the ticket of whoever comes in", async () => {
		await openDevServer();
		const asked = owner.ask(`${hub.at("fwd--attic--abc")}/sw.js`, { headers: { "service-worker": "script" } });
		expect((await asked).status).toBe(404);
		expect(computer.asMachine.some(({ request }) => request?.path === "/sw.js")).toBe(false);
	});

	it("leads nowhere where there is no such host, or no such name", async () => {
		for (const label of ["fwd--nobody--abc", "fwd--attic", "fwd--attic--abc--d", "fwd----abc", "attic"]) {
			const page = await owner.load(hub.at(label));
			expect(page.status, label).toBe(404);
		}
	});

	it("rule 6: closes what is open when the computer is removed", async () => {
		const at = "fwd--attic--abc";
		await openDevServer();
		const both = await openBoth(hub, owner, computer, at);
		await owner.ask(url(`/api/hosts/${computer.id}`), { method: "DELETE" });
		expect(await both.cut).toBe(true);
		await Promise.all([both.socket, both.own]);
	});
});

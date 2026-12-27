// Guests: people a host names. They sign in at a real provider, and open what they were given and nothing else.

import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { GUESTS_MAX } from "@gangway/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { hashOf } from "../src/core/random.ts";
import { byEmailAt } from "../src/features/door/contract.ts";
import { Browser } from "./support/browser.ts";
import {
	connectHost,
	OWNER,
	onceGivenUp,
	openBoth,
	ownerBrowser,
	post,
	proveAs,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
	visit,
} from "./support/hub.ts";
import { eventually, opened, type ScriptedHost } from "./support/scripted-host.ts";

const BOB = "bob@example.com";
const ANN = "ann@example.com";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;

beforeAll(async () => {
	const port = await freePort();
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, {
		bob: { sub: "1", email: "Bob@Example.com", email_verified: true },
		ann: { sub: "2", email: ANN, email_verified: true },
		eve: { sub: "3", email: "eve@example.com", email_verified: true },
	});
	hub = await testHub({
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one",
		...providerEnv("one", provider.discoveryUrl),
	});
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	vps = await connectHost(hub, owner, "VPS");
	await mac.connect();
	await vps.connect();
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});
beforeEach(async () => {
	mac.heard.length = 0;
	vps.heard.length = 0;
	expect(await mac.report([BOB])).toBe(204);
	expect(await vps.report([])).toBe(204);
});

const url = (path: string) => `${hub.settings.hub}${path}`;
const pis = async (browser: Browser) =>
	(JSON.parse((await browser.ask(url("/api/pis"))).body) as { name: string }[]).map(({ name }) => name);

async function signedIn(name: "ann" | "bob" | "eve"): Promise<Browser> {
	const browser = new Browser(hub.port);
	const page = await signInAt(hub, browser, "one", name);
	if (page.url !== url("/")) throw new Error(`signing in led to ${page.url}`);
	return browser;
}

describe("a guest", () => {
	it("sees the Pis that name them", async () => {
		const bob = await signedIn("bob");
		expect(JSON.parse((await bob.ask(url("/api/me"))).body)).toEqual({
			email: BOB,
			owner: false,
			pages: ["/sign-in", "/join", "/", "/app"],
		});
		expect(JSON.parse((await owner.ask(url("/api/me"))).body).pages).toContain("/connect");
		expect(await pis(bob)).toEqual(["Mac"]);
		await vps.report([BOB]);
		expect(await pis(bob)).toEqual(["Mac", "VPS"]);
		expect(await pis(owner)).toEqual(["Mac", "VPS"]);
	});

	it("is the same person on every device, to every Pi", async () => {
		await vps.report([BOB]);
		for (const bob of [await signedIn("bob"), await signedIn("bob")]) {
			for (const [host, label] of [
				[mac, "mac"],
				[vps, "vps"],
			] as const) {
				await visit(hub, bob, host, label);
				const asked = bob.ask(`${hub.at(label)}/who`);
				const open = await host.opened("/who");
				host.heard.length = 0;
				expect(open.principal).toEqual({ kind: "guest", who: { by: "email", id: BOB } });
				host.answer(open.connection_id);
				host.end(open.connection_id);
				expect((await asked).status).toBe(200);
			}
		}
	});

	it("is the owner where the owner's own email was added", async () => {
		await mac.report([OWNER]);
		await visit(hub, owner, mac, "mac");
		void owner.ask(`${hub.at("mac")}/who`).catch(() => {});
		expect((await mac.opened("/who")).principal).toEqual({ kind: "owner" });
	});

	it("gets in as it was after the hub restarted, before the Pi is back", async () => {
		const bob = await signedIn("bob");
		await hub.restart();
		expect(await pis(bob)).toEqual(["Mac"]);
		await vps.connect();
		// Those that are online first.
		expect(await pis(owner)).toEqual(["VPS", "Mac"]);
		await mac.connect();
		await visit(hub, bob, mac, "mac");
	});
});

describe("rule 2: a guest has nothing of the owner's", () => {
	it("on the server", async () => {
		const bob = await signedIn("bob");
		const { code } = JSON.parse(
			(await bob.ask(url("/v1/pairings"), post({ name: "Bob's", secret_hash: "0".repeat(64) }))).body,
		);
		for (const path of ["/api/pairings/find", "/api/pairings/approve"])
			expect((await bob.ask(url(path), post({ code }))).status).toBe(403);
		const rename = { ...post({ name: "Bob's" }), method: "PUT" };
		expect((await bob.ask(url(`/api/hosts/${mac.id}`), rename)).status).toBe(403);
		for (const host of [mac, vps])
			expect((await bob.ask(url(`/api/hosts/${host.id}`), { method: "DELETE" })).status).toBe(403);
		expect((await bob.load(url(`/connect?code=${code}`))).url).toBe(url("/"));
		expect(await pis(owner)).toEqual(["Mac", "VPS"]);
	});

	it("and names nobody: a Pi alone does, for itself", async () => {
		const bob = await signedIn("bob");
		const body = JSON.stringify({ guests: [{ by: "email", id: ANN }] });
		const put = { method: "PUT", headers: { "content-type": "application/json" }, body };
		for (const browser of [bob, owner])
			expect((await browser.ask(url(`/v1/servers/${mac.id}/guests`), put)).status).toBe(401);
		expect(await mac.report([ANN], vps.secret)).toBe(403);
		expect(await pis(await signedIn("ann"))).toEqual([]);
	});
});

const load = { headers: { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } };

describe("rule 10: who may not open a Pi gets no ticket for it", () => {
	const wanted = (label: string) => url(`/open?${new URLSearchParams({ at: label, state: "0".repeat(64), to: "/" })}`);

	it("neither a guest of another Pi nor a stranger, and it says no more than for one that isn't there", async () => {
		const bob = await signedIn("bob");
		const [other, none] = [await bob.ask(wanted("vps"), load), await bob.ask(wanted("nowhere"), load)];
		expect(other.status).toBe(404);
		expect(other.headers.location).toBeUndefined();
		expect(other.body).toBe(none.body);
		const stranger = await new Browser(hub.port).ask(wanted("mac"), load);
		expect(stranger.headers.location).toMatch(/^\/sign-in\?/);
	});

	it("those who may do get one", async () => {
		const bob = await signedIn("bob");
		for (const [browser, label] of [
			[bob, "mac"],
			[owner, "mac"],
			[owner, "vps"],
		] as const)
			expect((await browser.ask(wanted(label), load)).headers.location).toContain(
				`${hub.at(label)}/__visit?ticket=`,
			);
	});

	it("and one given just before they were taken off opens nothing", async () => {
		const bob = await signedIn("bob");
		await vps.report([BOB]);
		const state = "s".repeat(43);
		bob.cookies.set(new URL(hub.at("mac")).host, new Map([["__Host-state", state]]));
		const given = await bob.ask(
			url(`/open?${new URLSearchParams({ at: "mac", state: hashOf(state), to: "/" })}`),
			load,
		);
		await mac.report([]);
		expect((await bob.ask(given.headers.location ?? "", load)).status).toBe(303);
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
	});

	it("a report the hub can't read changes nothing", async () => {
		const bob = await signedIn("bob");
		expect(await mac.report(["nobody"])).toBe(400);
		const tooMany = Array.from({ length: GUESTS_MAX + 1 }, (_, at) => `g${at}@example.com`);
		expect(await mac.report(tooMany)).toBe(400);
		expect(await pis(bob)).toEqual(["Mac"]);
	});
});

describe("rule 10: the switcher in a Pi", () => {
	const names = async (browser: Browser, label: string) => {
		const { hub: address, pis } = JSON.parse((await browser.ask(`${hub.at(label)}/__pis`)).body);
		expect(address).toBe(hub.settings.hub);
		return (pis as { name: string }[]).map(({ name }) => name);
	};

	it("names a guest the Pis that let them in, at each of them, and the owner all", async () => {
		const bob = await signedIn("bob");
		await visit(hub, bob, mac, "mac");
		const boss = await ownerBrowser(hub);
		await visit(hub, boss, mac, "mac");
		expect(await names(bob, "mac")).toEqual(["Mac"]);
		expect(await names(boss, "mac")).toEqual(["Mac", "VPS"]);
		await vps.report([BOB]);
		await visit(hub, bob, vps, "vps");
		for (const label of ["mac", "vps"]) expect(await names(bob, label)).toEqual(["Mac", "VPS"]);
		await vps.report([]);
		expect(await names(bob, "mac")).toEqual(["Mac"]);
		expect((await bob.ask(`${hub.at("vps")}/__pis`)).status).toBe(401);
	});

	it("tells someone without a visit nothing, and the Pi never hears of it", async () => {
		const bob = await signedIn("bob");
		expect((await bob.ask(`${hub.at("mac")}/__pis`)).status).toBe(401);
		await visit(hub, bob, mac, "mac");
		await names(bob, "mac");
		const secret = { headers: { authorization: `Bearer ${mac.secret}` } };
		expect((await new Browser(hub.port).ask(`${hub.at("mac")}/__pis`, secret)).status).toBe(401);
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});
});

describe("rule 5: the hub alone says which guest asks", () => {
	it("whatever the browser claims", async () => {
		const bob = await signedIn("bob");
		await visit(hub, bob, mac, "mac");
		void bob
			.ask(`${hub.at("mac")}/me`, {
				headers: { "x-gangway-principal": '{"kind":"owner"}', "x-forwarded-user": OWNER },
			})
			.catch(() => {});
		const open = await mac.opened("/me");
		expect(open.principal).toEqual({ kind: "guest", who: { by: "email", id: BOB } });
		expect(JSON.stringify(open.request)).not.toMatch(/owner/);
	});
});

/** Long before the hub's own housekeeping would have noticed. */
const soon = <T>(promise: Promise<T>): Promise<T | "late"> =>
	Promise.race([promise, new Promise<"late">((resolve) => setTimeout(resolve, 2_000, "late"))]);

describe("rule 6: whom no Pi names any more is out at once", () => {
	it("their download, their WebSocket and their visit, and nobody else's", async () => {
		await mac.report([BOB, ANN]);
		const [bob, ann] = [await signedIn("bob"), await signedIn("ann")];
		await visit(hub, bob, mac, "mac");
		await visit(hub, ann, mac, "mac");
		const here = await openBoth(hub, bob, mac, "mac");
		const still = ann.open(`${hub.at("mac")}/still`);
		const other = (await mac.opened("/still")).connection_id;
		expect(await mac.report([ANN])).toBe(204);
		expect(await soon(here.cut)).toBe(true);
		expect(await soon(here.socket)).toBe(1008);
		await here.own;
		await eventually(() => mac.wasClosed(here.channel));
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		expect(await pis(bob)).toEqual([]);
		mac.answer(other);
		mac.end(other);
		expect((await still).statusCode).toBe(200);
	});

	it("of one Pi alone, while another still names them", async () => {
		await vps.report([BOB]);
		const bob = await signedIn("bob");
		await visit(hub, bob, vps, "vps");
		await visit(hub, bob, mac, "mac");
		const here = await openBoth(hub, bob, mac, "mac");
		await mac.report([]);
		expect(await soon(here.cut)).toBe(true);
		expect(await soon(here.socket)).toBe(1008);
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		expect((await bob.load(hub.at("mac"))).body).toContain("Nothing here");
		expect(await pis(bob)).toEqual(["VPS"]);
		const asked = bob.ask(`${hub.at("vps")}/x`);
		const { connection_id: channel } = await vps.opened("/x");
		vps.answer(channel);
		vps.end(channel);
		expect((await asked).status).toBe(200);
	});

	it("also while their request waits for the Pi to come back: it gets nothing", async () => {
		const bob = await signedIn("bob");
		await visit(hub, bob, mac, "mac");
		mac.link.terminate();
		await eventually(async () => JSON.parse((await owner.ask(url("/api/pis"))).body).at(-1).name === "Mac");
		const answer = bob.ask(`${hub.at("mac")}/late`);
		expect(await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 100, "waits"))])).toBe("waits");
		await mac.report([]);
		await mac.connect();
		expect(await answer).toMatchObject({ status: 503 });
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});

	it("when their Pi is removed", async () => {
		const own = await connectHost(hub, owner, "Short");
		await own.report([ANN]);
		const ann = await signedIn("ann");
		expect(await pis(ann)).toEqual(["Short"]);
		expect((await owner.ask(url(`/api/hosts/${own.id}`), { method: "DELETE" })).status).toBe(204);
		expect(await pis(ann)).toEqual([]);
	});
});

const LINK = "/_pi-roam/invite/0199a1b2.s3cret";

/** Follows a link at `label` as someone does who may have to sign in on the way, up to what the Pi is asked. */
async function follow(browser: Browser, host: ScriptedHost, label: string, path = LINK) {
	const loaded = browser.load(hub.at(label) + path);
	const open = await host.opened(path);
	host.answer(open.connection_id);
	host.end(open.connection_id);
	return { open, page: await loaded };
}

/** One request of the invite page, answered by the Pi. */
async function passes(browser: Browser, host: ScriptedHost, label: string, path: string, asking = {}) {
	const asked = browser.ask(hub.at(label) + path, asking);
	const open = await host.opened(path);
	host.answer(open.connection_id);
	host.end(open.connection_id);
	expect((await asked).status).toBe(200);
	return open;
}

describe("rule 10: one of Pi's invite links", () => {
	const joining = { kind: "joining", who: { by: "email", id: ANN } };

	it("leads whoever has it through the sign-in to the Pi's invite page, to join as the email they proved", async () => {
		const ann = new Browser(hub.port);
		const choice = await ann.load(hub.at("mac") + LINK);
		const form = await ann.load(url(byEmailAt(new URL(choice.url).search)));
		// The provider is asked right away, and hears nothing of the link.
		expect(form.url).toContain(provider.discoveryUrl.split("/.well-known")[0] ?? "");
		expect(form.url).not.toContain("s3cret");
		const arriving = proveAs(ann, form, "ann");
		const open = await mac.opened(LINK);
		mac.answer(open.connection_id);
		mac.end(open.connection_id);
		expect((await arriving).url).toBe(hub.at("mac") + LINK);
		expect(open.principal).toEqual(joining);
		expect((await passes(ann, mac, "mac", "/_pi-roam/invite/link.css")).principal).toEqual(joining);
		expect((await passes(ann, mac, "mac", "/_pi-roam/invite/", post({}))).principal).toEqual(joining);
		expect(hub.logged.join()).not.toContain("s3cret");
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
		expect(database.prepare("SELECT * FROM verification").all()).toEqual([]);
		database.close();
	});

	it("opens nothing else of that Pi, nor of another, nor of the hub", async () => {
		const ann = await signedIn("ann");
		await follow(ann, mac, "mac");
		mac.heard.length = 0;
		const own = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
		for (const path of [
			"/",
			"/_pi-roam/sign-in/gangway/",
			"/_pi-roam/ws",
			"/_pi-roam/invite",
			"/_p4/invite/",
			"/__pis",
		])
			expect((await ann.ask(hub.at("mac") + path, { headers: own })).status, path).toBe(401);
		for (const out of ["../sign-in/gangway/", "%2e%2e/sign-in/gangway/", "..\\sign-in\\gangway\\"])
			expect(await rawStatus(ann, "mac", `/_pi-roam/invite/${out}`), out).toBe(401);
		await expect(opened(ann.socket(`${hub.at("mac")}/_pi-roam/invite/`))).rejects.toThrow("401");
		expect((await ann.load(hub.at("mac"))).body).toContain("Nothing here");
		// Another Pi is asked for with the visit of the first, and with the ticket's way in for a page.
		const jar = ann.cookies.get(new URL(hub.at("mac")).host);
		ann.cookies.set(new URL(hub.at("vps")).host, new Map(jar));
		expect((await ann.ask(`${hub.at("vps")}/_pi-roam/invite/`, { headers: own })).status).toBe(401);
		expect((await ann.load(hub.at("vps"))).body).toContain("Nothing here");
		expect((await ann.load(`${hub.at("fwd--mac--abc")}/_pi-roam/invite/`)).body).toContain("Nothing here");
		expect(await pis(ann)).toEqual([]);
		expect((await ann.ask(url("/api/pairings/approve"), post({ code: "x" }))).status).toBe(403);
		for (const { heard } of [mac, vps]) expect(heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});

	it("rule 4: is not used by a page of another Pi", async () => {
		const ann = await signedIn("ann");
		await follow(ann, mac, "mac");
		const from = { ...post({}), headers: { "content-type": "application/json", origin: hub.at("vps") } };
		expect((await ann.ask(`${hub.at("mac")}/_pi-roam/invite/`, from)).status).toBe(403);
	});

	it("names the Pi to nobody who only has a link, when it is offline", async () => {
		const attic = await connectHost(hub, owner, "Secret Project");
		await owner.ask(url(`/api/hosts/${attic.id}`), { ...post({ name: "Renamed" }), method: "PUT" });
		const ann = await signedIn("ann");
		const page = await onceGivenUp(() => ann.load(hub.at("secret-project") + LINK));
		expect(page.status).toBe(503);
		expect(page.body).toContain("This Pi is offline");
		expect(page.body).not.toMatch(/Secret Project|Renamed/);
		await owner.ask(url(`/api/hosts/${attic.id}`), { method: "DELETE" });
	});

	it("rule 5: joins as whom the hub knows, whatever the browser claims", async () => {
		const ann = await signedIn("ann");
		await follow(ann, mac, "mac");
		const claims = { "x-gangway-principal": '{"kind":"guest","who":{"by":"email","id":"bob@example.com"}}' };
		const open = await passes(ann, mac, "mac", "/_pi-roam/invite/", { headers: claims });
		expect(open.principal).toEqual(joining);
		expect(JSON.stringify(open.request)).not.toContain("bob");
	});

	it("asks someone the Pi knows as themself, and lets the owner straight in, with the link unused", async () => {
		expect((await follow(await signedIn("bob"), mac, "mac")).open.principal).toEqual({
			kind: "guest",
			who: { by: "email", id: BOB },
		});
		mac.heard.length = 0;
		const boss = await ownerBrowser(hub);
		await visit(hub, boss, mac, "mac");
		expect((await boss.ask(hub.at("mac") + LINK, load)).headers.location).toBe("/");
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});

	it("lets them on with the visit they have, once the Pi names them, and no longer", async () => {
		const ann = await signedIn("ann");
		await follow(ann, mac, "mac");
		const using = ann.ask(`${hub.at("mac")}/_pi-roam/invite/`, post({ token: "0199a1b2.s3cret" }));
		const { connection_id: channel } = await mac.opened("/_pi-roam/invite/");
		await mac.report([BOB, ANN]);
		mac.answer(channel);
		mac.end(channel);
		expect((await using).status).toBe(200);
		expect((await passes(ann, mac, "mac", "/w/pi")).principal).toEqual({
			kind: "guest",
			who: { by: "email", id: ANN },
		});
		expect(await pis(ann)).toEqual(["Mac"]);
		await mac.report([BOB]);
		expect((await ann.ask(`${hub.at("mac")}/w/pi`)).status).toBe(401);
	});

	it("rule 9: takes no more of a Pi's channels than one person, however many have one", async () => {
		// Each from an address of their own: one alone may not ask as often.
		const joining = [await signedIn("ann"), await signedIn("ann"), await signedIn("eve")];
		for (const each of joining) {
			await follow(each, mac, "mac");
			mac.heard.length = 0;
		}
		const own = `${hub.at("mac")}/_pi-roam/invite/`;
		const all = joining.flatMap((each) => Array.from({ length: 43 }, () => each.ask(own, post({}))));
		const status = await Promise.race(all.map(async (asked) => (await asked).status));
		expect(status).toBe(503);
		const bob = await signedIn("bob");
		await visit(hub, bob, mac, "mac");
		await passes(bob, mac, "mac", "/w/pi");
		mac.link.terminate();
		await Promise.all(all);
		await mac.connect();
	});

	it("rule 9: is tried sixty times a minute at most, from one address", async () => {
		const ann = await signedIn("ann");
		await follow(ann, vps, "vps");
		vps.link.terminate();
		await eventually(async () => JSON.parse((await owner.ask(url("/api/pis"))).body).at(-1).online === false);
		const seen = await onceGivenUp(async () => {
			const seen: number[] = [];
			for (let count = 0; count < 60; count++)
				seen.push((await ann.ask(`${hub.at("vps")}/_pi-roam/invite/`, post({}))).status);
			return seen;
		});
		expect([seen[0], seen.at(-2), seen.at(-1)]).toEqual([503, 503, 429]);
		await vps.connect();
	});
});

/** The status of a request for `path` as it is written, which `new URL` would change. */
function rawStatus(browser: Browser, label: string, path: string): Promise<number> {
	const { host } = new URL(hub.at(label));
	const cookie = [...(browser.cookies.get(host) ?? [])].map(([name, value]) => `${name}=${value}`).join("; ");
	return new Promise((resolve, reject) => {
		const sent = request({ host: "127.0.0.1", port: hub.port, path, headers: { host, cookie }, agent: false });
		sent.on("response", (response) => {
			response.resume();
			resolve(response.statusCode ?? 0);
		});
		sent.on("error", reject);
		sent.end();
	});
}

// Guests: people a host names. They sign in at a real provider, and open what they were given and nothing else.

import { GUESTS_MAX } from "@gangway/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { hashOf } from "../src/core/random.ts";
import { Browser } from "./support/browser.ts";
import {
	connectHost,
	OWNER,
	openBoth,
	ownerBrowser,
	post,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
	visit,
} from "./support/hub.ts";
import { eventually, type ScriptedHost } from "./support/scripted-host.ts";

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
	expect(await mac.report({ [BOB]: "b0b" })).toBe(204);
	expect(await vps.report({})).toBe(204);
});

const url = (path: string) => `${hub.settings.hub}${path}`;
const me = async (browser: Browser) => (await browser.ask(url("/api/me"))).status;
const pis = async (browser: Browser) =>
	(JSON.parse((await browser.ask(url("/api/pis"))).body) as { name: string }[]).map(({ name }) => name);

async function signedIn(name: "ann" | "bob"): Promise<Browser> {
	const browser = new Browser(hub.port);
	const page = await signInAt(hub, browser, "one", name);
	if (page.url !== url("/")) throw new Error(`signing in led to ${page.url}`);
	return browser;
}

describe("a guest", () => {
	it("signs in once a Pi names them, and sees the Pis that do", async () => {
		expect((await signInAt(hub, new Browser(hub.port), "one", "ann")).url).toContain("error=not_invited");
		const bob = await signedIn("bob");
		expect(JSON.parse((await bob.ask(url("/api/me"))).body)).toEqual({
			email: BOB,
			owner: false,
			pages: ["/sign-in", "/", "/app"],
		});
		expect(JSON.parse((await owner.ask(url("/api/me"))).body).pages).toContain("/connect");
		expect(await pis(bob)).toEqual(["Mac"]);
		await vps.report({ [BOB]: "b0b-2" });
		expect(await pis(bob)).toEqual(["Mac", "VPS"]);
		expect(await pis(owner)).toEqual(["Mac", "VPS"]);
	});

	it("is the same person on every device, to each Pi by its own name for them", async () => {
		await vps.report({ [BOB]: "b0b-2" });
		for (const bob of [await signedIn("bob"), await signedIn("bob")]) {
			for (const [host, label, id] of [
				[mac, "mac", "b0b"],
				[vps, "vps", "b0b-2"],
			] as const) {
				await visit(hub, bob, host, label);
				const asked = bob.ask(`${hub.at(label)}/who`);
				const open = await host.opened("/who");
				host.heard.length = 0;
				expect(open.principal).toEqual({ kind: "guest", id });
				host.answer(open.connection_id);
				host.end(open.connection_id);
				expect((await asked).status).toBe(200);
			}
		}
	});

	it("is the owner where the owner's own email was added", async () => {
		await mac.report({ [OWNER]: "0" });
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
		const body = JSON.stringify({ guests: [{ email: ANN, id: "1" }] });
		const put = { method: "PUT", headers: { "content-type": "application/json" }, body };
		for (const browser of [bob, owner])
			expect((await browser.ask(url(`/v1/servers/${mac.id}/guests`), put)).status).toBe(401);
		expect(await mac.report({ [ANN]: "1" }, vps.secret)).toBe(403);
		expect((await signInAt(hub, new Browser(hub.port), "one", "ann")).url).toContain("error=not_invited");
	});
});

describe("rule 10: who may not open a Pi gets no ticket for it", () => {
	const wanted = (label: string) => url(`/open?${new URLSearchParams({ at: label, state: "0".repeat(64), to: "/" })}`);
	const load = { headers: { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } };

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
		await vps.report({ [BOB]: "b0b-2" });
		const state = "s".repeat(43);
		bob.cookies.set(new URL(hub.at("mac")).host, new Map([["__Host-state", state]]));
		const given = await bob.ask(
			url(`/open?${new URLSearchParams({ at: "mac", state: hashOf(state), to: "/" })}`),
			load,
		);
		await mac.report({});
		expect((await bob.ask(given.headers.location ?? "", load)).status).toBe(303);
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
	});

	it("a report the hub can't read changes nothing", async () => {
		const bob = await signedIn("bob");
		expect(await mac.report({ nobody: "1" })).toBe(400);
		const tooMany = Object.fromEntries(
			Array.from({ length: GUESTS_MAX + 1 }, (_, at) => [`g${at}@example.com`, "1"]),
		);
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
		await vps.report({ [BOB]: "b0b-2" });
		await visit(hub, bob, vps, "vps");
		for (const label of ["mac", "vps"]) expect(await names(bob, label)).toEqual(["Mac", "VPS"]);
		await vps.report({});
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
		expect(open.principal).toEqual({ kind: "guest", id: "b0b" });
		expect(JSON.stringify(open.request)).not.toMatch(/owner/);
	});
});

/** Long before the hub's own housekeeping would have noticed. */
const soon = <T>(promise: Promise<T>): Promise<T | "late"> =>
	Promise.race([promise, new Promise<"late">((resolve) => setTimeout(resolve, 2_000, "late"))]);

describe("rule 6: whom no Pi names any more is out at once", () => {
	it("their download, their WebSocket, their visit and their sign-in, and nobody else's", async () => {
		await mac.report({ [BOB]: "b0b", [ANN]: "a00" });
		const [bob, ann] = [await signedIn("bob"), await signedIn("ann")];
		await visit(hub, bob, mac, "mac");
		await visit(hub, ann, mac, "mac");
		const here = await openBoth(hub, bob, mac, "mac");
		const still = ann.open(`${hub.at("mac")}/still`);
		const other = (await mac.opened("/still")).connection_id;
		expect(await mac.report({ [ANN]: "a00" })).toBe(204);
		expect(await soon(here.cut)).toBe(true);
		expect(await soon(here.socket)).toBe(1008);
		await here.own;
		await eventually(() => mac.wasClosed(here.channel));
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		expect(await me(bob)).toBe(401);
		mac.answer(other);
		mac.end(other);
		expect((await still).statusCode).toBe(200);
		// Added again they sign in again: what they had stays closed.
		await mac.report({ [BOB]: "b0b-3" });
		expect(await me(bob)).toBe(401);
		expect((await bob.ask(`${hub.at("mac")}/x`)).status).toBe(401);
	});

	it("of one Pi alone, while another still names them", async () => {
		await vps.report({ [BOB]: "b0b-2" });
		const bob = await signedIn("bob");
		await visit(hub, bob, vps, "vps");
		await visit(hub, bob, mac, "mac");
		const here = await openBoth(hub, bob, mac, "mac");
		await mac.report({});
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
		await mac.report({});
		await mac.connect();
		expect(await answer).toMatchObject({ status: 503 });
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});

	it("when their Pi is removed", async () => {
		const own = await connectHost(hub, owner, "Short");
		await own.report({ [ANN]: "a00" });
		const ann = await signedIn("ann");
		expect((await owner.ask(url(`/api/hosts/${own.id}`), { method: "DELETE" })).status).toBe(204);
		expect(await me(ann)).toBe(401);
		await vps.report({ [ANN]: "a00" });
		expect(await me(ann)).toBe(401);
		await vps.report({});
		expect((await signInAt(hub, new Browser(hub.port), "one", "ann")).url).toContain("error=not_invited");
	});
});

describe("one of Pi's own invite links", () => {
	it("gets a page that says how people join here, whoever asks, and never reaches the Pi", async () => {
		const bob = await signedIn("bob");
		await visit(hub, bob, mac, "mac");
		const seen = [];
		for (const browser of [bob, new Browser(hub.port)])
			for (const label of ["mac", "nowhere"])
				seen.push(await browser.load(`${hub.at(label)}/_pi-roam/invite/`, { "sec-fetch-site": "cross-site" }));
		for (const page of seen) {
			expect(page.url).toContain("/_pi-roam/invite/");
			expect(page.body).toContain("Invite links don't work here");
			expect(page.body).toBe(seen[0]?.body);
		}
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});
});

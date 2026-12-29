// Connecting and removing hosts, and opening one: the hub with a scripted host and a scripted browser.

import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashOf, newSecret } from "../src/core/random.ts";
import { Browser } from "./support/browser.ts";
import {
	connectHost,
	OWNER,
	onceGivenUp,
	openBoth,
	ownerBrowser,
	post,
	type TestHub,
	testHub,
	visit as visitAt,
} from "./support/hub.ts";
import { closed, eventually, opened, type ScriptedHost } from "./support/scripted-host.ts";

let hub: TestHub;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	vps = await connectHost(hub, owner, "VPS");
	await mac.connect();
	await vps.connect();
	await visit(owner, "mac");
	await visit(owner, "vps");
});
afterAll(() => hub.stop());

const url = (path: string) => `${hub.settings.hub}${path}`;

const visit = (browser: Browser, label: "mac" | "vps", path?: string) =>
	visitAt(hub, browser, label === "mac" ? mac : vps, label, path);

const rename = (name: string) => ({ ...post({ name }), method: "PUT" });

const asHost = (host: ScriptedHost) => ({ headers: { authorization: `Bearer ${host.secret}` } });

describe("rule 2: only the owner connects and removes hosts", () => {
	it("nobody else approves a code, sees it, or removes a host", async () => {
		const stranger = new Browser(hub.port);
		const { body } = await stranger.ask(
			url("/v1/pairings"),
			post({ name: "Theirs", secret_hash: hashOf(newSecret()) }),
		);
		const { code } = JSON.parse(body);
		for (const path of ["/api/pairings/find", "/api/pairings/approve"])
			expect((await stranger.ask(url(path), post({ code }))).status).toBe(401);
		expect((await stranger.ask(url(`/api/hosts/${mac.id}`), { method: "DELETE" })).status).toBe(401);
		expect((await stranger.ask(url(`/api/hosts/${mac.id}`), rename("Theirs"))).status).toBe(401);
		expect((await stranger.load(url("/connect"))).url).toContain("/sign-in?next=");
	});

	it("the owner renames one, whose address stays", async () => {
		const own = await connectHost(hub, owner, "Mac mini");
		const at = url(`/api/hosts/${own.id}`);
		expect((await new Browser(hub.port).ask(at, { ...rename("Mine"), ...asHost(own) })).status).toBe(401);
		expect((await owner.ask(at, rename("  Living\n room "))).status).toBe(204);
		const pis = JSON.parse((await owner.ask(url("/api/pis"))).body);
		expect(pis).toContainEqual({ id: own.id, name: "Living room", address: hub.at("mac-mini"), online: false });
		for (const name of [" ", "x".repeat(61)]) expect((await owner.ask(at, rename(name))).status).toBe(400);
		expect((await owner.ask(url("/api/hosts/none"), rename("None"))).status).toBe(404);
		await owner.ask(at, { method: "DELETE" });
	});

	it("a host's secret does nothing of the owner's, and nothing to another host", async () => {
		const pi = new Browser(hub.port);
		expect((await pi.ask(url("/api/pis"), asHost(mac))).status).toBe(401);
		expect((await pi.ask(url("/api/me"), asHost(mac))).status).toBe(401);
		expect((await pi.ask(url(`/v1/servers/${vps.id}`), { method: "DELETE", ...asHost(mac) })).status).toBe(403);
		await expect(vps.pair("00000000-0000-4000-8000-000000000000", mac.secret)).rejects.toThrow("403");
	});

	it("the owner sees whom they approve, and a code works once", async () => {
		const secret = newSecret();
		const pi = new Browser(hub.port);
		const mine = () => pi.ask(url("/v1/pairings/mine"), { headers: { authorization: `Bearer ${secret}` } });
		expect((await mine()).status).toBe(404);
		const started = await pi.ask(
			url("/v1/pairings"),
			post({ name: "  New\u202e\nPi ", secret_hash: hashOf(secret) }),
		);
		const { code } = JSON.parse(started.body);
		expect(JSON.parse((await mine()).body)).toEqual({ status: "waiting" });
		const found = await owner.ask(url("/api/pairings/find"), post({ code }));
		expect(JSON.parse(found.body)).toEqual({ code, name: "New Pi", address: hub.at("new-pi") });
		expect((await owner.ask(url("/api/pairings/approve"), post({ code }))).status).toBe(204);
		expect((await owner.ask(url("/api/pairings/approve"), post({ code }))).status).toBe(404);
		expect(JSON.parse((await mine()).body)).toMatchObject({ status: "connected", address: hub.at("new-pi") });
	});

	it("a pairing that is given up can't be approved any more", async () => {
		const secret = newSecret();
		const pi = new Browser(hub.port);
		const started = await pi.ask(url("/v1/pairings"), post({ name: "Gone", secret_hash: hashOf(secret) }));
		const mine = { headers: { authorization: `Bearer ${secret}` } };
		expect((await pi.ask(url("/v1/pairings/mine"), { method: "DELETE", ...mine })).status).toBe(204);
		const { code } = JSON.parse(started.body);
		expect((await owner.ask(url("/api/pairings/approve"), post({ code }))).status).toBe(404);
	});

	it("a host may take back its own place", async () => {
		const own = await connectHost(hub, owner, "Short");
		await own.connect();
		const gone = closed(own.link);
		expect(
			(await new Browser(hub.port).ask(url(`/v1/servers/${own.id}`), { method: "DELETE", ...asHost(own) })).status,
		).toBe(204);
		expect(await gone).toBe(1008);
		await expect(own.connect()).rejects.toThrow("401");
	});
});

describe("opening a host", () => {
	it("goes by the hub and comes back to the page they wanted, signed in to Pi", async () => {
		const browser = await ownerBrowser(hub);
		const page = await visit(browser, "mac", "/w/1?app=x");
		expect(page.url).toBe(`${hub.at("mac")}/_pi-roam/sign-in/gangway/#route=%2Fw%2F1%3Fapp%3Dx`);
		expect(page.status).toBe(200);
	});

	it("asks who they are first, and goes on once they signed in", async () => {
		const page = await new Browser(hub.port).load(`${hub.at("mac")}/w/1`);
		const next = new URL(page.url).searchParams.get("next") ?? "";
		expect(page.url).toContain(`${hub.settings.hub}/sign-in`);
		expect(new URL(next, page.url).searchParams.get("to")).toBe("/w/1");
	});

	it("tells the host who asks and where, and none of the hub's secrets", async () => {
		const asked = owner.ask(`${hub.at("mac")}/x?y=z`, {
			headers: { "x-forwarded-for": "1.2.3.4", "x-gangway-principal": "guest", "x-mine": "yes" },
		});
		const open = await mac.opened("/x?y=z");
		expect(open.principal).toEqual({ kind: "owner" });
		expect(open.public_origin).toBe(hub.at("mac"));
		expect(open.request.headers).toContainEqual(["x-mine", "yes"]);
		expect(JSON.stringify(open)).not.toMatch(/__Host-|1\.2\.3\.4|guest/);
		mac.answer(open.connection_id, 200, [["set-cookie", "__Host-visit=other; Path=/; Secure"]]);
		mac.end(open.connection_id);
		expect((await asked).headers["set-cookie"]).toBeUndefined();
	});

	it("says when it is offline, and that there is none, only to its owner", async () => {
		const away = await connectHost(hub, owner, "Away");
		const page = await onceGivenUp(() => owner.load(hub.at("away")));
		expect(page.status).toBe(503);
		expect(page.body).toContain("Away is offline");
		expect((await owner.load(hub.at("nowhere"))).body).toContain("Nothing here");
		// A mistyped path at the hub itself leads to the list.
		expect(new URL((await owner.load(`${hub.settings.hub}/nowhere`)).url).pathname).toBe("/");
		for (const label of ["away", "nowhere"]) {
			const seen = await new Browser(hub.port).load(hub.at(label));
			expect(new URL(seen.url).pathname).toBe("/sign-in");
			expect(seen.body).not.toContain("Away");
		}
		expect(away.id).toBeDefined();
	});
});

describe("rule 3: each address has its own cookies", () => {
	it("a visit is `__Host-`, and opens the one host it is for", async () => {
		const jar = owner.cookies.get(new URL(hub.at("mac")).host);
		expect([...(jar?.keys() ?? [])]).toContain("__Host-visit");
		const browser = new Browser(hub.port);
		browser.cookies.set(new URL(hub.at("vps")).host, new Map(jar));
		expect((await browser.ask(`${hub.at("vps")}/x`)).status).toBe(401);
	});

	it("a ticket is of no use in another browser", async () => {
		const [thief, victim] = [await ownerBrowser(hub), await ownerBrowser(hub)];
		const toHub = await thief.ask(hub.at("mac"), { headers: { accept: "text/html" } });
		const toPi = await thief.ask(toHub.headers.location ?? "", { headers: { accept: "text/html" } });
		const ticket = toPi.headers.location ?? "";
		expect(ticket).toContain("/__visit?ticket=");
		expect((await victim.ask(ticket)).status).toBe(403);
	});
});

describe("rule 4: no page asks at another's address", () => {
	it("at a host's", async () => {
		mac.heard.length = 0;
		const at = `${hub.at("mac")}/x`;
		const from = { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors" };
		expect((await owner.ask(at, { headers: from })).status).toBe(403);
		expect((await owner.ask(at, { method: "POST", headers: { ...from, origin: hub.at("vps") } })).status).toBe(403);
		for (const path of ["/__leave", "/__pis"])
			expect((await owner.ask(hub.at("mac") + path, { headers: from })).status).toBe(403);
		await expect(opened(owner.socket(at, [], hub.at("vps")))).rejects.toThrow("403");
		expect(mac.heard).toEqual([]);
	});

	it("or at the hub's", async () => {
		const from = { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors", origin: hub.at("mac") };
		expect((await owner.ask(url("/api/pis"), { headers: from })).status).toBe(403);
		expect((await owner.ask(url(`/api/hosts/${mac.id}`), { method: "DELETE", headers: from })).status).toBe(403);
		expect((await owner.ask(url("/api/sign-out"), { ...post(), headers: from })).status).toBe(403);
		expect(JSON.parse((await owner.ask(url("/api/pis"))).body)).toContainEqual({
			id: mac.id,
			name: "Mac",
			address: hub.at("mac"),
			online: true,
		});
	});
});

describe("rule 10: when the hub can't tell, the answer is no", () => {
	it("for someone who isn't the owner any more, at each request", async () => {
		const browser = await ownerBrowser(hub);
		await visit(browser, "mac");
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
		const rename = (from: string, to: string) =>
			database.prepare('UPDATE "user" SET email = ? WHERE email = ?').run(to, from);
		rename(OWNER, "former@example.com");
		expect(JSON.parse((await browser.ask(url("/api/me"))).body)).toMatchObject({ owner: false });
		expect((await browser.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		rename("former@example.com", OWNER);
		database.close();
		expect((await browser.ask(url("/api/me"))).status).toBe(200);
	});
});

describe("rule 5: the hub alone says who asks", () => {
	it("no header opens a host", async () => {
		const answer = await new Browser(hub.port).ask(`${hub.at("mac")}/x`, {
			headers: { "x-gangway-principal": "owner", "x-forwarded-user": "owner@example.com" },
		});
		expect(answer.status).toBe(401);
	});
});

const open = async (browser: Browser) => {
	await visit(browser, "mac");
	return openBoth(hub, browser, mac, "mac");
};

describe("rule 6: what was taken back closes at once", () => {
	it("when the sign-in ends", async () => {
		const browser = await ownerBrowser(hub);
		const here = await open(browser);
		const elsewhere = await ownerBrowser(hub);
		await visit(elsewhere, "mac");
		const still = elsewhere.open(`${hub.at("mac")}/still`);
		const other = (await mac.opened("/still")).connection_id;
		await browser.ask(url("/api/sign-out"), post());
		expect(await here.cut).toBe(true);
		expect(await here.socket).toBe(1008);
		await here.own;
		await eventually(() => mac.wasClosed(here.channel));
		expect((await browser.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		// Another browser of the owner's goes on.
		expect(mac.wasClosed(other)).toBe(false);
		mac.answer(other);
		mac.end(other);
		expect((await still).statusCode).toBe(200);
	});

	it("on all devices at once, when its owner says so on one of them", async () => {
		const [here, lost, guest] = [await ownerBrowser(hub), await ownerBrowser(hub), new Browser(hub.port)];
		const there = await open(lost);
		expect((await guest.ask(url("/api/sign-out/everywhere"), post())).status).toBe(401);
		expect((await here.ask(url("/api/sign-out/everywhere"), post())).status).toBe(204);
		expect(await there.cut).toBe(true);
		await there.socket;
		for (const browser of [here, lost]) expect((await browser.ask(url("/api/me"))).status).toBe(401);
		expect((await lost.ask(`${hub.at("mac")}/__pis`)).status).toBe(401);
		owner = await ownerBrowser(hub);
		// What follows has the owner at both.
		for (const label of ["mac", "vps"] as const) await visit(owner, label);
	});

	it("when Pi signs out: the whole sign-in ends, with every visit of that browser", async () => {
		const browser = await ownerBrowser(hub);
		await visit(browser, "vps");
		const here = await open(browser);
		const page = await browser.load(`${hub.at("mac")}/__leave`, { "sec-fetch-site": "same-origin" });
		expect(page.url).toBe(`${hub.settings.hub}/sign-in?next=%2F`);
		expect(await here.cut).toBe(true);
		expect(await here.socket).toBe(1008);
		expect((await browser.ask(url("/api/me"))).status).toBe(401);
		// Pi's page loads itself again meanwhile. That leads to the sign-in too, not back in.
		expect(new URL((await browser.load(`${hub.at("mac")}/`)).url).pathname).toBe("/sign-in");
		expect((await browser.ask(`${hub.at("vps")}/x`)).status).toBe(401);
	});

	it("when the host is removed", async () => {
		const browser = await ownerBrowser(hub);
		const here = await open(browser);
		const link = closed(mac.link);
		expect((await owner.ask(url(`/api/hosts/${mac.id}`), { method: "DELETE" })).status).toBe(204);
		expect(await here.cut).toBe(true);
		await here.socket;
		expect(await link).toBe(1008);
		await expect(mac.connect()).rejects.toThrow("401");
		expect((await browser.ask(`${hub.at("mac")}/x`)).status).toBe(401);
		mac = await connectHost(hub, owner, "Mac");
		await mac.connect();
	});
});

describe("rule 7: codes have few tries", () => {
	it("for the owner too, and for strangers who ask for codes", async () => {
		const other = await testHub();
		const browser = await ownerBrowser(other);
		const find = () => browser.ask(`${other.settings.hub}/api/pairings/find`, post({ code: "BCDF-GHJK" }));
		const seen: number[] = [];
		for (let count = 0; count < 11; count++) seen.push((await find()).status);
		expect(seen).toEqual([...Array(10).fill(404), 429]);
		const ask = () =>
			browser.ask(`${other.settings.hub}/v1/pairings`, post({ name: "x", secret_hash: hashOf(newSecret()) }));
		const asked: number[] = [];
		for (let count = 0; count < 6; count++) asked.push((await ask()).status);
		expect(asked).toEqual([...Array(5).fill(201), 429]);
		await other.stop();
	});
});

describe("coming in", () => {
	it("has an end for one visitor, who else pushes out the tickets of all others", async () => {
		const flooding = await ownerBrowser(hub);
		const ask = () => flooding.ask(`${url("/open")}?${new URLSearchParams({ at: "mac", state: "a".repeat(64) })}`);
		const seen = await Promise.all(Array.from({ length: 125 }, ask));
		expect(seen.filter(({ status }) => status === 429)).toHaveLength(5);
	});
});

describe("a visit", () => {
	const load = { headers: { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } };
	const come = async (tab: Browser, to: string) => (await tab.ask(to, load)).headers.location ?? "";

	it("is one for a sign-in at a Pi, however often it comes in, so tabs that open at once all work", async () => {
		const browser = await ownerBrowser(hub);
		const jar = () => browser.cookies.get(new URL(hub.at("vps")).host) ?? new Map<string, string>();
		// Each step of both before the next of either.
		const asked = [await come(browser, hub.at("vps")), await come(browser, hub.at("vps"))];
		const tickets = [await come(browser, asked[0] ?? ""), await come(browser, asked[1] ?? "")];
		const visits: (string | undefined)[] = [];
		for (const ticket of tickets) {
			expect(await come(browser, ticket)).toContain("/_pi-roam/sign-in/");
			visits.push(jar().get("__Host-visit"));
		}
		expect(visits[0]).toBeTruthy();
		expect(visits[1]).toBe(visits[0]);
		expect((await browser.ask(`${hub.at("vps")}/__pis`)).status).toBe(200);
		const other = await ownerBrowser(hub);
		await other.ask(await come(other, await come(other, hub.at("vps"))), load);
		expect(other.cookies.get(new URL(hub.at("vps")).host)?.get("__Host-visit")).not.toBe(visits[0]);
	});

	it("is the hub's to give: none made up, changed or for another place opens anything", async () => {
		const host = new URL(hub.at("vps")).host;
		const mine = owner.cookies.get(host)?.get("__Host-visit") ?? "";
		const [session, signature = ""] = mine.split(".");
		const ask = async (visit: string, label = "vps") => {
			const thief = new Browser(hub.port);
			thief.cookies.set(new URL(hub.at(label)).host, new Map([["__Host-visit", visit]]));
			return (await thief.ask(`${hub.at(label)}/__pis`)).status;
		};
		expect(await ask(mine)).toBe(200);
		expect(await ask(mine, "mac")).toBe(401);
		const forged = [session, `${session}.`, `${session}.${"A".repeat(43)}`, `x${mine}`, `.${signature}`, ".", "x"];
		for (const visit of forged) expect(await ask(visit ?? ""), visit).toBe(401);
	});
});

describe("rule 8: secrets stay secret", () => {
	it("the database has their hashes, and the log nothing of them", async () => {
		const visitSecret = owner.cookies.get(new URL(hub.at("vps")).host)?.get("__Host-visit") ?? "";
		expect(visitSecret).toMatch(/^\w+\.[\w-]{43}$/);
		const files = ["hub.sqlite", "hub.sqlite-wal"].map((name) => readFileSync(`${hub.settings.dataFolder}/${name}`));
		for (const secret of [vps.secret, visitSecret]) {
			for (const file of files) expect(file.includes(secret)).toBe(false);
			expect(hub.logged.join("\n")).not.toContain(secret);
		}
		expect(files.some((file) => file.includes(hashOf(vps.secret)))).toBe(true);
	});

	it("nobody else on the hub's computer reads the database", () => {
		expect(statSync(hub.settings.dataFolder).mode & 0o777).toBe(0o700);
		expect(statSync(`${hub.settings.dataFolder}/hub.sqlite`).mode & 0o777).toBe(0o600);
	});
});

describe("rule 9: what comes from outside is bounded", () => {
	it("at the hub's own routes", async () => {
		const stranger = new Browser(hub.port);
		expect((await stranger.ask(url("/v1/pairings"), post({ name: "x".repeat(100_000) }))).status).toBe(413);
		expect((await stranger.ask(url("/v1/pairings"), post({ name: 1 }))).status).toBe(400);
		expect((await stranger.ask(url("/v1/pairings"), { ...post(), body: "{" })).status).toBe(400);
		expect((await stranger.ask(`${hub.settings.hub}//`)).status).toBe(400);
		expect((await stranger.ask(`${hub.at("mac")}//`)).status).toBe(400);
		expect(hub.logged).toEqual([]);
	});
});

describe("the hub's own pages", () => {
	it("run only the hub's code, in no frame, and say nothing to other sites", async () => {
		const [{ headers }, app] = [await owner.load(url("/")), await owner.load(url("/app"))];
		for (const page of [headers, app.headers])
			for (const rule of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "form-action 'none'"])
				expect(page["content-security-policy"]).toContain(rule);
		// The app alone shows something in a frame, and only what is below the domain.
		expect(headers["content-security-policy"]).not.toContain("frame-src");
		expect(app.headers["content-security-policy"]).toContain(`frame-src ${hub.at("*")}`);
		expect(headers["x-content-type-options"]).toBe("nosniff");
		expect(headers["referrer-policy"]).toBe("same-origin");
		expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
		expect((await new Browser(hub.port).ask(url("/assets/app.js"))).body).toBe("// the app");
	});
});

describe("after a restart of the hub", () => {
	it("hosts and visits are as before", async () => {
		await hub.restart();
		await vps.connect();
		vps.heard.length = 0;
		const asked = owner.ask(`${hub.at("vps")}/again`);
		const { connection_id: channel } = await vps.opened("/again");
		vps.answer(channel, 204);
		vps.end(channel);
		expect((await asked).status).toBe(204);
	});
});

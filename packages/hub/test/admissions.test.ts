// Guests without an email: a browser that chose so at an invite link, and what everybody else tries with its cookie.

import type { Who } from "@gangway/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { aloneAt } from "../src/features/door/contract.ts";
import { Browser } from "./support/browser.ts";
import {
	connectHost,
	openBoth,
	ownerBrowser,
	post,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
	visit,
} from "./support/hub.ts";
import { opened, type ScriptedHost } from "./support/scripted-host.ts";
import { publish } from "./support/upload.ts";

const INVITE = "/_pi-roam/invite/";
const LINK = `${INVITE}0199a1b2.s3cret`;
const OWN = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const LOAD = { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;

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
	vps = await connectHost(hub, owner, "VPS");
	await mac.connect();
	await vps.connect();
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});
beforeEach(async () => {
	await mac.report([]);
	await vps.report([]);
	for (const host of [mac, vps]) host.heard.length = 0;
});

const url = (path: string) => hub.settings.hub + path;
const jar = (browser: Browser, label = "mac") => {
	const { host } = new URL(hub.at(label));
	const cookies = browser.cookies.get(host) ?? new Map<string, string>();
	browser.cookies.set(host, cookies);
	return cookies;
};
const ADMISSION = "__Host-admission";
/** A browser that has nothing but the cookie `value`. */
const having = (value: string, label = "mac", name = ADMISSION) => {
	const browser = new Browser(hub.port);
	jar(browser, label).set(name, value);
	return browser;
};
const asked = () => [mac, vps].flatMap(({ heard }) => heard.filter(({ type }) => type === "connection_open"));

/** What the Pi is asked while `act` goes on, answered. */
async function answered(act: Promise<unknown>, path: string, host = mac) {
	const open = await host.opened(path);
	host.answer(open.connection_id);
	host.end(open.connection_id);
	await act;
	host.heard.length = 0;
	return open;
}

/** Opens the link, and chooses to go on without an email. Answers who the Pi hears of. */
async function choose(browser: Browser, link = LINK): Promise<Who> {
	const choice = await browser.load(hub.at("mac") + link);
	expect(choice.url).toContain(url("/join?"));
	expect(asked()).toEqual([]);
	const { principal, request } = await answered(browser.load(url(aloneAt(new URL(choice.url).search))), INVITE);
	expect(JSON.stringify(request)).not.toContain("s3cret");
	if (principal.kind !== "joining") throw new Error(principal.kind);
	return principal.who;
}

/** A browser that the Pi lets in without an email. */
async function admitted(): Promise<{ readonly browser: Browser; readonly who: Who }> {
	const browser = new Browser(hub.port);
	const who = await choose(browser);
	await mac.report([who]);
	return { browser, who };
}
const status = async (browser: Browser, path = "/x", label = "mac") =>
	(await browser.ask(hub.at(label) + path, { headers: OWN })).status;

describe("rule 10: a link in a browser that isn't signed in", () => {
	it("asks how to join, and the Pi hears of it only after that: a chat app's preview uses nothing up", async () => {
		const browser = new Browser(hub.port);
		for (const headers of [LOAD, { accept: "text/html" }]) {
			const page = await browser.load(hub.at("mac") + LINK, headers);
			expect(page.url).toContain(url("/join?"));
			expect(page.status).toBe(200);
		}
		expect(asked()).toEqual([]);
		expect(jar(browser).has(ADMISSION)).toBe(false);
		expect(await choose(browser)).toEqual({ by: "admission", id: expect.stringMatching(/^[\w-]{43}$/) });
		expect(hub.logged.join()).not.toContain("s3cret");
	});

	it("opens the Pi's invite page and nothing else until the Pi names them", async () => {
		const browser = new Browser(hub.port);
		await choose(browser);
		for (const path of ["/", "/_pi-roam/ws", "/_pi-roam/sign-in/gangway/", "/__pis", "/_p4/invite/"])
			expect(await status(browser, path), path).toBe(401);
		await expect(opened(browser.socket(hub.at("mac") + INVITE))).rejects.toThrow("401");
		expect(asked()).toEqual([]);
		const using = browser.ask(hub.at("mac") + INVITE, post({ token: "0199a1b2.s3cret" }));
		expect((await answered(using, INVITE)).principal.kind).toBe("joining");
	});

	it("asks again at each link, and takes someone signed in meanwhile as themself", async () => {
		const browser = new Browser(hub.port);
		const first = await choose(browser);
		expect(await choose(browser)).not.toEqual(first);
		await signInAt(hub, browser, "one", "bob");
		mac.heard.length = 0;
		const { principal } = await answered(browser.load(hub.at("mac") + LINK), LINK);
		expect(principal).toEqual({ kind: "joining", who: { by: "email", id: "bob@example.com" } });
	});

	it("rule 9: is tried sixty times a minute from one address, however many ids it gets", async () => {
		const seen: number[] = [];
		const address = "2001:db8::1";
		const ids = [];
		for (let count = 0; count < 3; count++) {
			const one = new Browser(hub.port, address);
			await choose(one);
			ids.push(jar(one).get(ADMISSION) ?? "");
		}
		mac.link.on("message", () => {
			for (const open of asked()) if (open.type === "connection_open") mac.answer(open.connection_id, 204);
			for (const open of asked()) if (open.type === "connection_open") mac.end(open.connection_id);
			mac.heard.length = 0;
		});
		for (let count = 0; count < 58; count++) {
			const one = new Browser(hub.port, address);
			jar(one).set(ADMISSION, ids[count % 3] ?? "");
			seen.push((await one.ask(hub.at("mac") + INVITE, post({}))).status);
		}
		expect([seen[0], seen[56], seen[57]]).toEqual([204, 204, 429]);
		await mac.connect();
	});
});

describe("rule 10: a cookie from what was at the address before", () => {
	const connectLab = async (...whos: Who[]) => {
		const lab = await connectHost(hub, owner, "Lab");
		await lab.connect();
		await lab.report(whos);
		return lab;
	};
	const remove = (path: string) => owner.ask(url(path), { method: "DELETE" });
	const BOB: Who = { by: "email", id: "bob@example.com" };

	it("opens no page where a Pi was, and no Pi where a page was", async () => {
		const before = await connectLab();
		const bob = new Browser(hub.port);
		await signInAt(hub, bob, "one", "bob");
		const alone = new Browser(hub.port);
		const { url: choice } = await alone.load(hub.at("lab") + LINK);
		const { principal } = await answered(alone.load(url(aloneAt(new URL(choice).search))), INVITE, before);
		if (principal.kind !== "joining") throw new Error(principal.kind);
		await before.report([BOB, principal.who]);
		await visit(hub, bob, before, "lab");
		for (const browser of [bob, alone]) await answered(browser.ask(`${hub.at("lab")}/x`), "/x", before);
		await visit(hub, owner, before, "lab");
		await remove(`/api/hosts/${before.id}`);

		await publish(hub, mac, { name: "lab", files: { "index.html": "for me alone", x: "x" } });
		for (const browser of [bob, alone]) {
			expect(jar(browser, "lab").size).toBeGreaterThan(0);
			for (const path of ["/", "/x", INVITE]) expect(await status(browser, path, "lab"), path).toBe(401);
			expect((await browser.load(hub.at("lab"))).body).not.toContain("for me alone");
		}
		expect((await owner.ask(hub.at("lab"))).body).toBe("for me alone");
		await remove("/api/pages/lab");

		const after = await connectLab();
		for (const browser of [bob, alone]) expect(await status(browser, "/x", "lab")).toBe(401);
		expect(after.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
		const open = await answered(owner.ask(`${hub.at("lab")}/x`), "/x", after);
		expect(open.principal).toEqual({ kind: "owner" });
		await remove(`/api/hosts/${after.id}`);
	});
});

describe("rule 10: a guest without an email", () => {
	it("is in at that one Pi, as whom it named, and has nothing of the hub's", async () => {
		const { browser, who } = await admitted();
		const open = await answered(browser.ask(`${hub.at("mac")}/w/pi`), "/w/pi");
		expect(open.principal).toEqual({ kind: "guest", who });
		expect(JSON.stringify(open.request)).not.toContain("__Host-");
		const pis = await browser.ask(`${hub.at("mac")}/__pis`);
		expect(JSON.parse(pis.body)).toEqual({ pis: [expect.objectContaining({ name: "Mac" })] });
		expect(pis.headers["set-cookie"]?.[0]).toMatch(/^__Host-admission=.+; Path=\/; HttpOnly; Secure; SameSite=Lax/);
		const page = await publish(hub, mac, { public: false });
		mac.heard.length = 0;
		for (const label of ["vps", "fwd--mac--abc", new URL(page.address).host.split(".")[0] ?? ""]) {
			jar(browser, label).set(ADMISSION, jar(browser).get(ADMISSION) ?? "");
			expect(await status(browser, "/", label), label).toBe(401);
			expect((await browser.load(hub.at(label))).url).toContain(provider.discoveryUrl.split("/.well-known")[0]);
		}
		jar(browser, "hub").set(ADMISSION, jar(browser).get(ADMISSION) ?? "");
		for (const path of ["/api/pis", "/api/me", "/api/changes"])
			expect((await browser.ask(url(path))).status, path).toBe(401);
		expect(asked()).toEqual([]);
	});

	it("goes on as themself with another link, and keeps what they are known by", async () => {
		const { browser, who } = await admitted();
		const before = jar(browser).get(ADMISSION);
		const { principal } = await answered(browser.load(hub.at("mac") + LINK), LINK);
		expect(principal).toEqual({ kind: "guest", who });
		// The page that asks was still open in another tab.
		const waiting = new Browser(hub.port);
		const { search } = new URL((await waiting.load(hub.at("mac") + LINK)).url);
		jar(browser).set("__Host-state", jar(waiting).get("__Host-state") ?? "");
		await answered(browser.load(url(aloneAt(search))), LINK);
		expect(jar(browser).get(ADMISSION)).toBe(before);
	});

	it("rule 6: is out at once when the Pi no longer names them, with all that is open", async () => {
		const { browser } = await admitted();
		const here = await openBoth(hub, browser, mac, "mac");
		await mac.report([]);
		expect(await here.cut).toBe(true);
		expect(await here.socket).toBe(1008);
		expect(await status(browser)).toBe(401);
		const page = await browser.load(hub.at("mac"));
		expect(page.status).toBe(404);
		expect(page.body).toContain("You no longer have access");
		// With an email they may be someone there, and that is all they are then.
		await mac.report(["bob@example.com"]);
		await signInAt(hub, browser, "one", "bob");
		await visit(hub, browser, mac, "mac");
		expect(jar(browser).has(ADMISSION)).toBe(false);
	});

	it("is in as before after the hub restarted, and not where the Pi took them off meanwhile", async () => {
		const { browser, who } = await admitted();
		await hub.restart();
		await mac.connect();
		await vps.connect();
		mac.heard.length = 0;
		await answered(browser.ask(`${hub.at("mac")}/x`), "/x");
		await mac.report([]);
		expect(await status(browser)).toBe(401);
		await mac.report([who]);
		await answered(browser.ask(`${hub.at("mac")}/x`), "/x");
	});

	it("is told that signing out was the end of it", async () => {
		const { browser } = await admitted();
		const before = jar(browser).get(ADMISSION) ?? "";
		expect(
			(await browser.ask(`${hub.at("mac")}/__leave`, { headers: { "sec-fetch-site": "same-site" } })).status,
		).toBe(403);
		expect(jar(browser).get(ADMISSION)).toBe(before);
		// Also while the Pi still names them, and however Pi's page loads itself again.
		for (const path of ["/__leave", "/", "/w/pi"])
			expect((await browser.load(hub.at("mac") + path)).body, path).toContain("To come back, ask for a new link.");
		expect(jar(browser).get(ADMISSION)).not.toBe(before);
		expect(await status(browser)).toBe(401);
	});
});

describe("rule 10: the cookie of a guest without an email", () => {
	it("is nobody's when it is made up, altered, of another Pi or of another kind", async () => {
		const { browser, who } = await admitted();
		const good = jar(browser).get(ADMISSION) ?? "";
		const [, signature = ""] = good.split(".");
		await vps.report([who]);
		mac.heard.length = 0;
		for (const forged of [
			"",
			who.id,
			`${who.id}.`,
			`${who.id}.${"A".repeat(43)}`,
			`${who.id.slice(0, -1)}_.${signature}`,
			`.${signature}`,
		])
			expect(await status(having(forged), INVITE), forged).toBe(401);
		expect(await status(having(good, "vps"), INVITE, "vps")).toBe(401);
		// Neither is ever taken for the other, whatever is in it.
		expect(await status(having(good, "mac", "__Host-visit"))).toBe(401);
		const boss = await ownerBrowser(hub);
		await visit(hub, boss, mac, "mac");
		expect(await status(having(jar(boss).get("__Host-visit") ?? ""), INVITE)).toBe(401);
		expect(asked()).toEqual([]);
	});

	it("is a new one at each choice: whoever put theirs into this browser isn't let in with it", async () => {
		const attacker = new Browser(hub.port);
		const theirs = await choose(attacker);
		const victim = having(jar(attacker).get(ADMISSION) ?? "");
		const own = await choose(victim);
		expect(own).not.toEqual(theirs);
		await mac.report([own]);
		expect(await status(attacker)).toBe(401);
		await answered(victim.ask(`${hub.at("mac")}/x`), "/x");
	});

	it("gives way to a sign-in that may open this Pi", async () => {
		const { browser, who } = await admitted();
		const boss = await ownerBrowser(hub);
		await visit(hub, boss, mac, "mac");
		jar(boss).set(ADMISSION, jar(browser).get(ADMISSION) ?? "");
		mac.heard.length = 0;
		expect((await answered(boss.ask(`${hub.at("mac")}/x`), "/x")).principal).toEqual({ kind: "owner" });
		// Once that ended, what is left is the other.
		await boss.ask(url("/api/sign-out"), post());
		expect((await answered(boss.ask(`${hub.at("mac")}/x`), "/x")).principal).toEqual({ kind: "guest", who });
	});
});

describe("rule 4: another page can't choose for someone", () => {
	it("they are asked, whatever address it leads them to", async () => {
		const browser = new Browser(hub.port);
		const elsewhere = { ...LOAD, "sec-fetch-site": "cross-site" };
		const other = new Browser(hub.port);
		const { search } = new URL((await other.load(hub.at("mac") + LINK)).url);
		const to = new URLSearchParams({ state: new URLSearchParams(search).get("state") ?? "", to: LINK });
		for (const start of [url(aloneAt(search)), `${hub.at("mac")}/__admit?${to}`, `${hub.at("mac")}/__admit`]) {
			const page = await browser.load(start, elsewhere);
			expect(page.url, start).toMatch(/\/join\?|\/interaction\//);
			expect(jar(browser).has(ADMISSION)).toBe(false);
		}
		// What led nowhere else before doesn't now.
		for (const at of ["evil.example/", "nowhere", ""])
			expect(
				(await browser.ask(url(`/open?alone&${new URLSearchParams({ at, to: LINK })}`), { headers: LOAD })).headers
					.location,
			).toMatch(/^\/sign-in/);
		expect(asked()).toEqual([]);
	});

	it("nor show them the choice in a frame", async () => {
		const framed = { ...LOAD, "sec-fetch-dest": "iframe", "sec-fetch-site": "same-site" };
		const page = await new Browser(hub.port).load(hub.at("mac") + LINK, framed);
		expect(page.body).toContain("top.location.reload()");
		const choice = await new Browser(hub.port).load(url("/join"));
		expect(choice.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
	});
});

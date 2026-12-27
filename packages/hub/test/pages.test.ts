// Published pages: a host sends them, the hub keeps them, and who may read, change and end them.

import { readdirSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { devNull } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import {
	LEAVE_PATH,
	PAGE_FILE_MAX,
	PAGE_HEAD_MAX,
	PAGE_MAX,
	PAGES_MAX,
	PIS_PATH,
	pagePath,
	pagesPath,
} from "@gangway/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { receive } from "../src/features/pages/upload.ts";
import { Browser } from "./support/browser.ts";
import {
	addComputer,
	connectHost,
	ownerBrowser,
	post,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
} from "./support/hub.ts";
import { eventually, type ScriptedHost } from "./support/scripted-host.ts";
import { asHost, publish, sendPage, uploadOf } from "./support/upload.ts";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;
let stranger: Browser;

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
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});
beforeEach(() => {
	stranger = new Browser(hub.port);
});

const url = (path: string) => `${hub.settings.hub}${path}`;
const bundles = () => readdirSync(join(hub.settings.dataFolder, "pages"));
const database = <T>(act: (raw: DatabaseSync) => T): T => {
	const raw = new DatabaseSync(join(hub.settings.dataFolder, "hub.sqlite"));
	try {
		return act(raw);
	} finally {
		raw.close();
	}
};
const named = () =>
	database((raw) => (raw.prepare("SELECT bundle FROM pages").all() as { bundle: string }[]).map((row) => row.bundle));
const listed = async (host: ScriptedHost) =>
	JSON.parse((await asHost(hub, host, "GET", pagesPath(host.id))).body).pages.map(
		({ page }: { page: string }) => page,
	);
const removeAtHub = (page: string) => owner.ask(url(`/api/pages/${page}`), { method: "DELETE" });
const setPublic = (page: string, isPublic: boolean) => owner.ask(url(`/api/pages/${page}`), post({ public: isPublic }));

describe("a public page", () => {
	const files = {
		"index.html": "<h1>first</h1>",
		"docs/index.html": "<h1>docs</h1>",
		"docs/größe 1.txt": "text",
		"data.bin": "0123456789",
		"empty.css": "",
	};

	it("is read by anyone at an address of its own, whole or in parts, also while its Pi is off", async () => {
		const page = await publish(hub, mac, { title: "Site", public: true, files });
		expect(page).toMatchObject({
			title: "Site",
			public: true,
			bytes: Buffer.byteLength(Object.values(files).join("")),
		});
		expect(page.address).toMatch(/^http:\/\/[0-9a-f]{32}\.localhost:\d+$/);
		const read = async (path: string, headers = {}) => stranger.ask(page.address + path, { headers });

		expect(await read("/")).toMatchObject({ status: 200, body: "<h1>first</h1>" });
		expect((await read("/docs/")).body).toBe("<h1>docs</h1>");
		expect((await read("/docs?a=1")).headers.location).toBe("/docs/?a=1");
		expect((await read(encodeURI("/docs/größe 1.txt"))).body).toBe("text");
		expect(await read("/empty.css")).toMatchObject({ status: 200, body: "" });
		for (const path of [
			"/none",
			"/data.bin/",
			"/INDEX.html",
			"/%00",
			"/%",
			"/docs%2findex.html/",
			"/..%2f..%2fhub.sqlite",
		])
			expect((await read(path)).status, path).toBe(404);

		expect(await read("/data.bin", { range: "bytes=2-4" })).toMatchObject({ status: 206, body: "234" });
		expect(await read("/data.bin", { range: "bytes=-3" })).toMatchObject({ status: 206, body: "789" });
		expect((await read("/data.bin", { range: "bytes=10-" })).status).toBe(416);
		const { etag = "" } = (await read("/data.bin")).headers;
		expect((await read("/data.bin", { "if-none-match": etag })).status).toBe(304);
		expect((await read("/data.bin", { range: "bytes=2-4", "if-range": '"other"' })).status).toBe(200);
		const head = await stranger.ask(`${page.address}/data.bin`, { method: "HEAD" });
		expect([head.status, head.headers["content-length"], head.body]).toEqual([200, "10", ""]);
		await removeAtHub(page.page);
	});

	it("gives browsers no room: no cookie, no guessing, no search engine, no frame, no copy kept, no service worker", async () => {
		const page = await publish(hub, mac, {
			public: true,
			files: { "index.html": "x", "a.js": "x", b: "<h1>x</h1>" },
		});
		for (const [path, type] of [
			["/", "text/html; charset=utf-8"],
			["/a.js", "text/javascript; charset=utf-8"],
			["/b", "application/octet-stream"],
			["/none", "application/json"],
		] as const) {
			const { headers } = await owner.ask(page.address + path);
			expect(headers["content-type"]).toBe(type);
			expect(headers["set-cookie"]).toBeUndefined();
			expect(headers["x-content-type-options"]).toBe("nosniff");
			expect(headers["x-robots-tag"]).toContain("noindex");
			expect(headers["content-security-policy"]).toMatch(/frame-ancestors '(self|none)'/);
			expect(headers["cache-control"]).toMatch(/private, no-cache|no-store/);
			expect(headers["referrer-policy"]).toBe("same-origin");
		}
		const worker = await stranger.ask(`${page.address}/a.js`, { headers: { "service-worker": "script" } });
		expect(worker.status).toBe(404);
		expect((await stranger.ask(page.address, { method: "POST" })).status).toBe(405);
		await removeAtHub(page.page);
	});

	it("is replaced whole behind the same link, and keeps who may read it", async () => {
		const page = await publish(hub, mac, { public: true, files });
		const again = await publish(hub, mac, { page: page.page, title: "New", files: { "index.html": "second" } });
		expect(again).toMatchObject({ page: page.page, address: page.address, title: "New", public: true });
		expect((await stranger.ask(page.address)).body).toBe("second");
		expect((await stranger.ask(`${page.address}/data.bin`)).status).toBe(404);
		expect(bundles()).toEqual(named());
		await publish(hub, mac, { page: page.page, public: false });
		expect((await stranger.load(page.address)).url).toContain("/interaction/");
		await removeAtHub(page.page);
	});
});

describe("a private page", () => {
	it("opens for the signed-in owner alone, in the way a Pi opens", async () => {
		const page = await publish(hub, mac, { files: { "index.html": "mine", "a/b.html": "deep" } });
		expect(page.public).toBe(false);
		expect((await stranger.load(page.address)).url).toContain("/interaction/");
		expect((await stranger.ask(`${page.address}/index.html`)).status).toBe(401);

		const opened = await owner.load(`${page.address}/a/b.html?x=1`);
		expect(opened).toMatchObject({ url: `${page.address}/a/b.html?x=1`, body: "deep" });
		// One visit is for one page, and neither for another nor for a Pi.
		const other = await publish(hub, mac);
		const jar = owner.cookies.get(new URL(page.address).host) ?? new Map();
		expect([...jar.keys()]).toContain("__Host-visit");
		for (const elsewhere of [other.address, hub.at("mac")]) {
			const thief = new Browser(hub.port);
			thief.cookies.set(new URL(elsewhere).host, new Map(jar));
			expect((await thief.ask(`${elsewhere}/index.html`)).status).toBe(401);
		}
		await removeAtHub(page.page);
		await removeAtHub(other.page);
	});

	it("not for a guest, who hears no more than of one that isn't there", async () => {
		const page = await publish(hub, mac);
		await mac.report(["bob@example.com"]);
		const bob = new Browser(hub.port);
		await signInAt(hub, bob, "one", "bob");
		const refused = await bob.load(page.address);
		expect(refused).toMatchObject({ status: 404 });
		expect(refused.body).toContain("Nothing here");
		// Nor may they see or change any.
		expect((await bob.load(url("/pages"))).url).toBe(url("/"));
		expect((await bob.ask(url("/api/pages"))).status).toBe(403);
		expect((await bob.ask(url(`/api/pages/${page.page}`), post({ public: true }))).status).toBe(403);
		expect((await bob.ask(url(`/api/pages/${page.page}`), { method: "DELETE" })).status).toBe(403);
		await removeAtHub(page.page);
	});

	it("rule 4: gives a page of another address nothing, although its requests carry the owner's cookies", async () => {
		const page = await publish(hub, mac);
		await owner.load(page.address);
		const from = { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" };
		expect((await owner.ask(page.address, { headers: from })).status).toBe(403);
		const frame = { "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" };
		expect((await owner.ask(page.address, { headers: frame })).status).toBe(403);
		await removeAtHub(page.page);
	});
});

it("no page's address names the owner's Pis or signs them out, as a Pi's does", async () => {
	for (const isPublic of [true, false]) {
		const page = await publish(hub, mac, { public: isPublic });
		await owner.load(page.address);
		for (const path of [PIS_PATH, LEAVE_PATH]) expect((await owner.ask(page.address + path)).status).toBe(404);
		expect((await owner.ask(url("/api/me"))).status).toBe(200);
		await removeAtHub(page.page);
	}
});

/** A download that is under way and far from its end. */
const reading = async (browser: Browser, address: string) => {
	const answer = await browser.open(`${address}/large.bin`);
	answer.pause();
	return new Promise<boolean>((resolve) => {
		answer.on("close", () => resolve(!answer.complete));
		answer.on("error", () => {});
		// Reads on only later: the hub can't have sent it all by then.
		setTimeout(() => answer.resume(), 200);
	});
};
const large = { "index.html": "x", "large.bin": "x".repeat(20 * 1024 * 1024) };

describe("a page's name", () => {
	/** One of their own: each may publish only so often. */
	let press: ScriptedHost;
	beforeAll(async () => {
		press = await connectHost(hub, owner, "Press");
	});
	const named = async (name: unknown, page?: string) => {
		const { status, body } = await sendPage(hub, press, uploadOf({ name }), page);
		return [status, JSON.parse(body).error];
	};
	const TAKEN = [409, "name_taken"];
	const removeHost = (id: string) => owner.ask(url(`/api/hosts/${id}`), { method: "DELETE" });

	it("is its address, and no new host's", async () => {
		const page = await publish(hub, press, { name: "report", public: true });
		expect(page).toMatchObject({ page: "report", address: hub.at("report") });
		expect((await stranger.ask(page.address)).body).toBe("<h1>hello</h1>");
		const pi = await connectHost(hub, owner, "Report");
		const pis = JSON.parse((await owner.ask(url("/api/pis"))).body);
		expect(pis.find(({ id }: { id: string }) => id === pi.id).address).toBe(hub.at("report-2"));
		expect(await named("report-2")).toEqual(TAKEN);
		await removeHost(pi.id);
		await removeAtHub("report");
	});

	it("is refused when it doesn't fit, is reserved, or a Pi, a computer or another page has it", async () => {
		const kept = bundles();
		for (const name of ["", "Report", "a b", "a--b", "-a", "a-", "a.b", "é", "x".repeat(31), "fwd--mac--a", 1])
			expect(await named(name), String(name)).toEqual([400, "bad_request"]);
		const computer = await addComputer(hub, owner, "Attic");
		const page = await publish(hub, vps, { name: "x".repeat(30) });
		for (const name of ["hub", "www", "api", "mac", "vps", "attic", page.page])
			expect(await named(name), name).toEqual(TAKEN);
		await removeAtHub(page.page);
		await removeHost(computer.id);
		expect(bundles()).toEqual(kept);
	});

	it("given to a page that is there, moves it: the old link stops at once, and the old name is free", async () => {
		const random = await publish(hub, press, { public: true, files: large });
		const cut = reading(stranger, random.address);
		await stranger.ask(random.address);
		const first = await publish(hub, press, { page: random.page, name: "first" });
		expect(await cut).toBe(true);
		expect(first).toMatchObject({ page: "first", address: hub.at("first"), public: true });
		expect((await stranger.load(random.address)).body).toContain("No page here");

		expect(await named("mac", "first")).toEqual(TAKEN);
		const second = await publish(hub, press, { page: "first", name: "second", public: false });
		// What isn't there is answered as what isn't theirs.
		for (const address of [first.address, second.address]) {
			expect((await stranger.ask(address)).status).toBe(401);
			expect((await stranger.load(address)).url).toContain("/interaction/");
		}
		expect((await owner.load(first.address)).body).toContain("Nothing here");
		expect((await owner.load(second.address)).body).toBe("<h1>hello</h1>");
		expect((await sendPage(hub, press, uploadOf({}), "first")).status).toBe(404);

		for (const same of [{}, { name: "second" }])
			expect(await publish(hub, press, { page: "second", ...same })).toMatchObject({
				page: "second",
				public: false,
			});
		expect(await publish(hub, press, { name: "first" })).toMatchObject({ page: "first" });
		expect((await listed(press)).toSorted()).toEqual(["first", "second"]);
		await removeAtHub("first");
		await removeAtHub("second");
		expect(bundles()).toEqual([]);
	});

	it("goes to one of two who send for it at once, and to no page if a Pi got it meanwhile", async () => {
		const sending = () => {
			const sent = new Browser(hub.port).start(url(pagesPath(press.id)), {
				method: "POST",
				headers: { authorization: `Bearer ${press.secret}` },
			});
			const status = new Promise((resolve) => sent.on("response", ({ statusCode }) => resolve(statusCode)));
			const upload = uploadOf({ name: "wanted" });
			sent.write(upload.slice(0, -1));
			return { status, end: () => sent.end(upload.slice(-1)) };
		};
		const both = [sending(), sending()];
		await eventually(() => bundles().length === 2);
		for (const { end } of both) end();
		expect((await Promise.all(both.map(({ status }) => status))).toSorted()).toEqual([201, 409]);
		await removeAtHub("wanted");

		const late = sending();
		await eventually(() => bundles().length === 1);
		const pi = await connectHost(hub, owner, "Wanted");
		late.end();
		expect(await late.status).toBe(409);
		expect(bundles()).toEqual([]);
		await removeHost(pi.id);
	});
});

describe("rule 6: what is taken back is gone at once", () => {
	const files = large;

	it("a page made private: for who has the link, and who is reading", async () => {
		const page = await publish(hub, mac, { public: true, files });
		const cut = reading(stranger, page.address);
		await stranger.ask(page.address);
		expect((await setPublic(page.page, false)).status).toBe(204);
		expect(await cut).toBe(true);
		expect((await stranger.ask(`${page.address}/index.html`)).status).toBe(401);
		expect((await owner.load(page.address)).body).toBe("x");
		await setPublic(page.page, true);
		expect((await stranger.ask(page.address)).status).toBe(200);
		await removeAtHub(page.page);
	});

	it("a deleted page: at the hub, or by its Pi", async () => {
		for (const [isPublic, end] of [
			[true, removeAtHub],
			[false, (page: string) => asHost(hub, mac, "DELETE", pagePath(mac.id, page))],
		] as const) {
			const page = await publish(hub, mac, { public: isPublic, files });
			const reader = isPublic ? stranger : owner;
			if (!isPublic) await owner.load(page.address);
			const cut = reading(reader, page.address);
			await reader.ask(page.address);
			expect((await end(page.page)).status).toBe(204);
			expect(await cut).toBe(true);
			expect((await reader.ask(page.address)).status).toBe(404);
			expect((await reader.load(page.address)).body).toContain("No page here");
			expect(bundles()).toEqual(named());
		}
	});

	it("a private page, when its owner signs out", async () => {
		const page = await publish(hub, mac, { files });
		const other = await ownerBrowser(hub);
		await other.load(page.address);
		const cut = reading(other, page.address);
		await other.ask(page.address);
		await other.ask(url("/api/sign-out"), post());
		expect(await cut).toBe(true);
		expect((await other.ask(page.address)).status).toBe(401);
		await removeAtHub(page.page);
	});
});

describe("rule 2: a page is its Pi's", () => {
	it("no other lists, changes or deletes it, and no browser publishes", async () => {
		const page = await publish(hub, mac, { public: true });
		expect(await listed(mac)).toEqual([page.page]);
		expect(await listed(vps)).toEqual([]);
		expect((await sendPage(hub, vps, uploadOf({}), page.page)).status).toBe(404);
		expect((await asHost(hub, vps, "DELETE", pagePath(vps.id, page.page))).status).toBe(404);
		for (const [method, path] of [
			["GET", pagesPath(mac.id)],
			["POST", pagesPath(mac.id)],
			["PUT", pagePath(mac.id, page.page)],
			["DELETE", pagePath(mac.id, page.page)],
		] as const) {
			const body = method === "POST" || method === "PUT" ? uploadOf({}) : "";
			expect((await asHost(hub, vps, method, path, body)).status).toBe(403);
			expect((await owner.ask(url(path), { method, body })).status).toBe(401);
		}
		expect((await stranger.ask(page.address)).body).toBe("<h1>hello</h1>");
		await removeAtHub(page.page);
	});

	it("and it stays when that Pi is removed, for the owner to keep or delete", async () => {
		const old = await connectHost(hub, owner, "Old");
		const page = await publish(hub, old, { public: true });
		await owner.ask(url(`/api/hosts/${old.id}`), { method: "DELETE" });
		expect((await stranger.ask(page.address)).status).toBe(200);
		const [row] = JSON.parse((await owner.ask(url("/api/pages"))).body);
		expect(row).toMatchObject({ page: page.page, pi: null, public: true });
		expect((await removeAtHub(page.page)).status).toBe(204);
		expect(JSON.parse((await owner.ask(url("/api/pages"))).body)).toEqual([]);
	});
});

describe("rule 9: an upload is bounded and whole, or leaves nothing", () => {
	const send = async (body: string) => (await sendPage(hub, mac, body)).status;
	const head = (files: unknown, more = {}) => `${JSON.stringify({ title: "x", files, ...more })}\n`;
	const index = { path: "index.html", size: 1 };

	it("names no way out of its folder, no hidden file, nothing twice", async () => {
		for (const path of [
			"../x",
			"a/../../x",
			"/etc/x",
			"a//b",
			"a/",
			".env",
			"a/.git/x",
			"a\\b",
			"a\0b",
			"",
			"e\u0301",
		])
			expect(await send(`${head([index, { path, size: 1 }])}xx`), JSON.stringify(path)).toBe(400);
		expect(await send(`${head([index, index])}xx`)).toBe(400);
		expect(await send(`${head([{ path: "a.html", size: 1 }])}x`)).toBe(400);
		expect(await send(head([]))).toBe(400);
	});

	it("is as long as it says, and no longer than it may be", async () => {
		expect(await send(head([index]))).toBe(400);
		expect(await send(`${head([index])}xx`)).toBe(400);
		expect(await send(head([{ ...index, size: PAGE_FILE_MAX + 1 }]))).toBe(400);
		expect(await send(head([{ ...index, size: -1 }]))).toBe(400);
		const large = Array.from({ length: 2 }, (_, at) => ({ path: `${at}`, size: PAGE_FILE_MAX }));
		expect(2 * PAGE_FILE_MAX).toBeGreaterThan(PAGE_MAX);
		expect(await send(head([index, ...large]))).toBe(400);
		expect(await send(head(Array.from({ length: 1001 }, (_, at) => ({ path: `${at}`, size: 0 }))))).toBe(400);
		expect(await send("x".repeat(PAGE_HEAD_MAX + 2))).toBe(400);
		expect(await send("nothing")).toBe(400);
		expect(await send(`${head([index], { title: " " })}x`)).toBe(400);
		expect(await send(`${head([index], { public: "yes" })}x`)).toBe(400);
	});

	it("hears why it isn't taken, however much it still had to send", async () => {
		const files = { "index.html": "x".repeat(30 * 1024 * 1024) };
		const answer = await sendPage(hub, mac, uploadOf({ files }), "0".repeat(32));
		expect([answer.status, answer.body]).toEqual([404, '{"error":"not_found"}']);
	});

	it("is given up when it falls silent, at its start or anywhere after", async () => {
		// On the real clock: the one in `time.test.ts` starts a stopped timer again, which Node's doesn't.
		const file = await open(devNull, "w");
		for (const said of ["", "{", '{"title":"x","files":[{"path":"index.html","size":9}]}\nhalf']) {
			const source = new PassThrough();
			if (said !== "") source.write(said);
			const late = new Promise((resolve) => setTimeout(resolve, 2_000, "late"));
			expect(await Promise.race([receive(source, file, () => undefined, 50), late])).toEqual({ kind: "cut" });
		}
		await file.close();
	});

	it("cut off halfway, it leaves the page as it was", async () => {
		const page = await publish(hub, mac, { public: true });
		const sent = stranger.start(url(pagePath(mac.id, page.page)), {
			method: "PUT",
			headers: { authorization: `Bearer ${mac.secret}` },
		});
		sent.write(`${head([{ ...index, size: 1000 }])}half`);
		await eventually(() => bundles().length === 2);
		sent.destroy();
		await eventually(() => bundles().length === 1);
		expect((await stranger.ask(page.address)).body).toBe("<h1>hello</h1>");
		await removeAtHub(page.page);
	});

	it("deleted while a new one is on its way, it stays deleted", async () => {
		const page = await publish(hub, mac, { public: true });
		const sent = new Browser(hub.port).start(url(pagePath(mac.id, page.page)), {
			method: "PUT",
			headers: { authorization: `Bearer ${mac.secret}` },
		});
		const status = new Promise((resolve) => sent.on("response", ({ statusCode }) => resolve(statusCode)));
		sent.write(head([index]));
		await eventually(() => bundles().length === 2);
		await removeAtHub(page.page);
		sent.end("x");
		expect(await status).toBe(404);
		expect((await stranger.ask(page.address)).status).toBe(404);
		expect(bundles()).toEqual([]);
	});

	it("all together have a limit, in number and in bytes", async () => {
		const page = await publish(hub, mac);
		database((raw) => raw.prepare("UPDATE pages SET bytes = ?").run(2 * 1024 ** 3 - 10));
		const answer = await sendPage(hub, mac, uploadOf({}));
		expect([answer.status, answer.body]).toEqual([507, '{"error":"no_room"}']);
		await removeAtHub(page.page);
		database((raw) => {
			const add = raw.prepare("INSERT INTO pages VALUES (?, ?, 'x', 0, ?, 1, 0)");
			for (let at = 0; at < PAGES_MAX; at++) add.run(`x${at}`, mac.id, `x${at}`);
		});
		expect((await sendPage(hub, mac, uploadOf({}))).body).toBe('{"error":"too_many_pages"}');
		database((raw) => raw.exec("PRAGMA foreign_keys = ON; DELETE FROM pages"));
		expect(bundles()).toEqual([]);
	});
});

describe("after a crash", () => {
	it("what nothing names is removed at the next start, and what is named is there", async () => {
		const page = await publish(hub, mac, { public: true });
		await hub.restart(async () => {
			writeFileSync(join(hub.settings.dataFolder, "pages", "half"), "an upload that never ended");
		});
		expect(bundles()).toEqual(named());
		expect((await stranger.ask(page.address)).body).toBe("<h1>hello</h1>");
		await removeAtHub(page.page);
	});
});

// What the hub's open pages hear of a change, and who hears nothing.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { followChanges } from "../src/core/web/follow.ts";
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
import { asHost, publish } from "./support/upload.ts";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;

const url = (path: string) => hub.settings.hub + path;
const BOB = "bob@example.com";
const rename = (host: ScriptedHost, name: string) =>
	owner.ask(url(`/api/hosts/${host.id}`), { ...post({ name }), method: "PUT" });
const remove = (host: ScriptedHost) => owner.ask(url(`/api/hosts/${host.id}`), { method: "DELETE" });
/** Longer than changes are collected before they are told. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

/** The stream of a page `browser` has open. */
async function listen(browser: Browser) {
	const answer = await browser.open(url("/api/changes"));
	const words: string[] = [];
	let isOver = false;
	answer.on("data", (bytes) => words.push(...(String(bytes).match(/(?<=data: )\w+/g) ?? [])));
	answer.on("error", () => {});
	answer.on("close", () => {
		isOver = true;
	});
	return {
		answer,
		words,
		isOver: () => isOver,
		changes: () => words.filter((word) => word === "changed").length,
		leave: () => answer.destroy(),
	};
}

beforeAll(async () => {
	const port = await freePort();
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, {
		bob: { sub: "1", email: BOB, email_verified: true },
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
beforeEach(aWhile);

describe("the owner's page", () => {
	it("hears of every change of a list, once for each", async () => {
		const page = await listen(owner);
		let another: ScriptedHost | undefined;
		let computer: ScriptedHost | undefined;
		let published = "";
		const steps: readonly (readonly [string, () => unknown])[] = [
			[
				"a Pi that is connected",
				async () => {
					another = await connectHost(hub, owner, "Another");
				},
			],
			["a Pi that is removed", () => another && remove(another)],
			["a Pi's name", () => rename(mac, "Mac mini")],
			["offline", () => mac.link.terminate()],
			["online", () => mac.connect()],
			[
				"a computer that is added and comes",
				async () => {
					computer = await addComputer(hub, owner);
				},
			],
			["a computer's name", () => computer && rename(computer, "Cellar")],
			["a computer that is removed", () => computer && remove(computer)],
			[
				"a page",
				async () => {
					published = (await publish(hub, vps)).page;
				},
			],
			["a page for everyone", () => owner.ask(url(`/api/pages/${published}`), post({ public: true }))],
			["a page's title", () => publish(hub, vps, { page: published, title: "Another" })],
			["a page that is deleted", () => asHost(hub, vps, "DELETE", `/v1/servers/${vps.id}/pages/${published}`)],
		];
		for (const [count, [what, act]] of steps.entries()) {
			await act();
			await eventually(() => page.changes() > count).catch(() => expect.fail(`not told: ${what}`));
			expect(page.changes(), what).toBe(count + 1);
		}
		await aWhile();
		expect(page.changes()).toBe(steps.length);
		page.leave();
	});

	it("hears of many at once as one, and nothing of what no list shows", async () => {
		const page = await listen(owner);
		for (let count = 0; count < 20; count++) await rename(mac, `Mac ${count}`);
		await eventually(() => page.changes() > 0);
		await aWhile();
		expect(page.changes()).toBeLessThanOrEqual(3);
		const before = page.changes();
		await vps.report([BOB]);
		await vps.report([]);
		await aWhile();
		expect(page.changes()).toBe(before);
		page.leave();
	});

	it("hears now and then that nothing is new", async () => {
		const page = await listen(owner);
		await eventually(() => page.words.length === 1);
		hub.tidy();
		await eventually(() => page.words.length === 2);
		expect(page.words).toEqual(["alive", "alive"]);
		expect(page.answer.headers).toMatchObject({ "content-type": "text/event-stream", "cache-control": "no-store" });
		page.leave();
	});

	it("rule 9: is one of twenty a person may have, and leaves its place", async () => {
		const pages = await Promise.all(Array.from({ length: 20 }, () => listen(owner)));
		expect((await owner.ask(url("/api/changes"))).status).toBe(429);
		for (const page of pages) page.leave();
		await eventually(async () => {
			const page = await listen(owner);
			page.leave();
			return page.answer.statusCode === 200;
		});
	});
});

describe("someone else", () => {
	it("hears of the Pis they may open, and of nothing they may not know", async () => {
		await mac.report([BOB]);
		const bob = new Browser(hub.port);
		await signInAt(hub, bob, "one", "bob");
		await aWhile();
		const page = await listen(bob);
		vps.link.terminate();
		await vps.connect();
		await rename(vps, "Server");
		const computer = await addComputer(hub, owner);
		await remove(computer);
		await publish(hub, mac, { public: true });
		await vps.report(["ann@example.com"]);
		await aWhile();
		expect(page.words).toEqual(["alive"]);
		await rename(mac, "Mac");
		await eventually(() => page.changes() === 1);
		await mac.report([]);
		await eventually(() => page.changes() === 2);
		await rename(mac, "Mac again");
		await aWhile();
		expect(page.changes()).toBe(2);
		page.leave();
	});

	it("rule 4: without a sign-in, or from a page elsewhere, gets no stream", async () => {
		expect((await new Browser(hub.port).ask(url("/api/changes"))).status).toBe(401);
		const headers = { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors" };
		expect((await owner.ask(url("/api/changes"), { headers })).status).toBe(403);
	});
});

describe("rule 6: a stream", () => {
	it("ends with its sign-in, and no other does", async () => {
		const other = await ownerBrowser(hub);
		const [mine, others] = [await listen(owner), await listen(other)];
		await other.ask(url("/api/sign-out"), post());
		// At once, and not when the hub next tidies up.
		await aWhile();
		expect(others.isOver()).toBe(true);
		expect(mine.isOver()).toBe(false);
		mine.leave();
	});

	it("ends when its sign-in ran out", async () => {
		const page = await listen(owner);
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 3600_000 });
		try {
			hub.tidy();
		} finally {
			vi.useRealTimers();
		}
		await eventually(page.isOver);
		owner = await ownerBrowser(hub);
	});

	it("doesn't hold up a hub that stops, also with a change still to tell", async () => {
		const page = await listen(owner);
		await rename(mac, "Mac at last");
		const began = performance.now();
		await hub.restart();
		expect(performance.now() - began).toBeLessThan(2_000);
		await eventually(page.isOver);
		await aWhile();
		expect(hub.logged.filter((line) => line.startsWith("telling"))).toEqual([]);
	});
});

describe("a page in the browser", () => {
	/** What a page has of its browser, driven by the test. */
	class Source {
		static all: Source[] = [];
		isClosed = false;
		onopen?: () => void;
		onerror?: () => void;
		onmessage?: (event: { readonly data: string }) => void;
		constructor() {
			Source.all.push(this);
		}
		close() {
			this.isClosed = true;
		}
	}
	const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
	const show = (state: "visible" | "hidden") => {
		page.visibilityState = state;
		page.dispatchEvent(new Event("visibilitychange"));
	};
	const open = () => Source.all.filter(({ isClosed }) => !isClosed);

	it("asks when it hears of a change or has a new connection, and else never", () => {
		vi.useFakeTimers();
		vi.stubGlobal("EventSource", Source);
		vi.stubGlobal("document", page);
		try {
			let looks = 0;
			const stop = followChanges(() => looks++);
			const [first] = open();
			first?.onopen?.();
			expect(looks).toBe(1);
			for (let count = 0; count < 60; count++) {
				vi.advanceTimersByTime(10_000);
				first?.onmessage?.({ data: "alive" });
			}
			expect(looks).toBe(1);
			first?.onmessage?.({ data: "changed" });
			expect(looks).toBe(2);
			// The hub is away. Behind Cloudflare a browser would give up by itself.
			first?.onerror?.();
			expect([looks, open().length]).toEqual([2, 0]);
			vi.advanceTimersByTime(2_000);
			expect([looks, open().length]).toEqual([3, 1]);
			open()[0]?.onopen?.();
			expect(looks).toBe(4);
			// The computer slept: nobody ends such a connection.
			vi.advanceTimersByTime(30_000);
			expect([looks, open().length]).toEqual([4, 0]);
			vi.advanceTimersByTime(2_000);
			expect([looks, open().length]).toEqual([5, 1]);
			show("hidden");
			expect(open()).toHaveLength(0);
			vi.advanceTimersByTime(3_600_000);
			expect([looks, open().length]).toEqual([5, 0]);
			show("visible");
			expect(open()).toHaveLength(1);
			stop();
			show("visible");
			expect(open()).toHaveLength(0);
		} finally {
			vi.unstubAllGlobals();
			vi.useRealTimers();
		}
	});
});

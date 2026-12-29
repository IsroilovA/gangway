// The app's side of the notifications contract, by its own cases, and its service worker's script in a scope of its own.
// All of it in a real browser is in `test/notifications.test.ts`.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { appAt, TAP, WORKER_PATH, workerFolder } from "../src/features/app/contract.ts";
import { answer, askedIn, hello } from "../src/features/app/web/notifications/messages.ts";
import { Browser } from "./support/browser.ts";
import { type TestHub, testHub } from "./support/hub.ts";
import cases from "./support/notifications.json" with { type: "json" };

const { channel, toHost, toPage, taps, push } = cases;
const HUB = "https://hub.example.com";
const PI = "https://mac.example.com";

let hub: TestHub;
beforeAll(async () => {
	hub = await testHub();
});
afterAll(() => hub.stop());

it("takes and ignores what the contract says, and says what a page takes", () => {
	for (const message of toHost.takes) expect(askedIn({ channel, message })).toEqual(message);
	for (const message of toHost.ignores) expect(askedIn({ channel, message }), JSON.stringify(message)).toBeUndefined();
	expect(askedIn({ channel: "other", message: toHost.takes[0] })).toBeUndefined();
	for (const data of [undefined, null, "hello", 1, []]) expect(askedIn(data)).toBeUndefined();

	const [greeting, on, refused, off] = toPage.takes;
	const pi = { id: "1", name: "Mac", address: PI, online: true };
	expect(hello(pi, "notAsked", HUB)).toEqual({ channel, message: { ...greeting, opens: `${HUB}/app?show=` } });
	const address = on?.address ?? { endpoint: "", p256dh: "", auth: "" };
	expect(answer(1, { kind: "turnedOn", address })).toEqual({ channel, message: on });
	expect(answer(1, { kind: "refused", why: "dismissed" })).toEqual({ channel, message: refused });
	expect(answer(2, { kind: "turnedOff" })).toEqual({ channel, message: off });
	for (const { page, address } of taps)
		expect(HUB + appAt(page)).toBe(address.replace("https://app.example.com/?", `${HUB}/app?`));
});

it("gives its script to a browser nobody is signed in with, for the folders below its own", async () => {
	const script = await new Browser(hub.port).ask(`${hub.settings.hub}${WORKER_PATH}?pi=x`);
	expect(script).toMatchObject({
		status: 200,
		headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
	});
	expect(workerFolder("1").startsWith(WORKER_PATH.replace(/[^/]+$/, ""))).toBe(true);
});

type Shown = { readonly title: string; readonly data: { readonly url: string; readonly tag: string }; close(): void };

/** The Pi's service worker, started with open pages that take a tap or don't. */
function started(pages: readonly boolean[] = []) {
	const did: string[] = [];
	const screen = new Set<Shown>();
	const handlers = new Map<string, (event: object) => void>();
	const self = {
		location: new URL(`${HUB}${WORKER_PATH}?${new URLSearchParams({ pi: PI })}`),
		addEventListener: (name: string, run: (event: object) => void) => handlers.set(name, run),
		registration: {
			getNotifications: async () => [...screen],
			showNotification: async (title: string, options: Pick<Shown, "data">) => {
				const shown = { title, ...options, close: () => void screen.delete(shown) };
				screen.add(shown);
			},
		},
		clients: {
			matchAll: async () =>
				pages.map((takes, index) => ({
					postMessage: ({ type, url }: { type: string; url: string }, [port]: MessagePort[]) => {
						expect(type).toBe(TAP);
						did.push(`ask ${index} ${url}`);
						if (takes) port?.postMessage(true);
					},
					focus: () => did.push(`focus ${index}`),
				})),
			openWindow: (url: string) => did.push(`open ${url}`),
		},
	};
	const source = readFileSync(new URL("../src/features/app/web/notifications/worker.js", import.meta.url), "utf8");
	// Its wait for a page that takes no tap is over sooner here.
	const soon = (act: () => void, ms: number) => setTimeout(act, ms / 20);
	runInNewContext(source, { self, URL, MessageChannel, setTimeout: soon });
	const send = async (name: string, event: object) => {
		const waits: unknown[] = [];
		handlers.get(name)?.({ ...event, waitUntil: (one: unknown) => waits.push(one) });
		await Promise.all(waits);
	};
	const pushed = (navigate: string, tag = "build") =>
		send("push", {
			data: { json: () => ({ ...push, notification: { ...push.notification, navigate, tag, data: { tag } } }) },
		});
	const tap = () => send("notificationclick", { notification: [...screen][0] });
	return { did, screen, pushed, tap };
}

it("shows each push, in place of the earlier one of its tag", async () => {
	const { screen, pushed } = started();
	await pushed(HUB + appAt(PI));
	await pushed(HUB + appAt(PI), "other");
	await pushed(HUB + appAt(`${PI}/new`));
	expect([...screen].map(({ data }) => data.url)).toEqual([HUB + appAt(PI), HUB + appAt(`${PI}/new`)]);
});

it("leads a tap to the first page that takes it, else to a new one", async () => {
	const url = HUB + appAt(`${PI}/at/w/1`);
	for (const [pages, expected] of [
		[
			[false, true, true],
			[`ask 0 ${url}`, `ask 1 ${url}`, "focus 1"],
		],
		[[false], [`ask 0 ${url}`, `open ${url}`]],
		[[], [`open ${url}`]],
	] as const) {
		const { did, screen, pushed, tap } = started(pages);
		await pushed(url);
		await tap();
		expect(did).toEqual(expected);
		expect(screen.size).toBe(0);
	}
});

it("leads a tap nowhere but to its own Pi in the app", async () => {
	for (const url of [
		"https://evil.example/",
		`https://evil.example${appAt(PI)}`,
		`${HUB}/sign-in?${new URLSearchParams({ show: PI })}`,
		HUB + appAt("https://vps.example.com/at/w/1"),
		HUB + appAt("https://mac.example.com.evil.example/"),
		`${PI}/at/w/1`,
	]) {
		const { did, pushed, tap } = started([true]);
		await pushed(url);
		await tap();
		expect(did, url).toEqual([]);
	}
});

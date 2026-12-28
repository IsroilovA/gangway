// Notifications in the hub's app, in a real browser. The Pis' pages are small ones of the test's own that speak the
// contract: the app knows no more of whoever asks. Only the push service is a stand-in, and a tap comes from the test: no
// program can press on a notification.

import { createECDH } from "node:crypto";
import { parseHubMessage } from "@gangway/protocol";
import type { CDPSession, Frame, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appAt, workerFolder } from "../packages/hub/src/features/app/contract.ts";
import { makeOwnerLink } from "../packages/hub/src/features/sign-in/owner-link.ts";
import type { Browser } from "../packages/hub/test/support/browser.ts";
import {
	connectHost,
	ownerBrowser,
	post,
	providerEnv,
	type TestHub,
	testHub,
} from "../packages/hub/test/support/hub.ts";
import type { ScriptedHost } from "../packages/hub/test/support/scripted-host.ts";
import { freePort } from "../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../scripts/local/provider.ts";
import { buildPages } from "../scripts/local/stack.ts";
import { askingPage } from "./support/asking-page.ts";
import { startApp } from "./support/browser.ts";
import { signIn } from "./support/person.ts";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;
let vps: ScriptedHost;
let attic: ScriptedHost;
let app: Page;
const HUB = () => hub.settings.hub;
const MAC = () => hub.at("mac");
const VPS = () => hub.at("vps");

/** Has `host` answer every request with a page that asks for pushes signed with a key of its own. */
function answers(host: ScriptedHost): void {
	const keys = createECDH("prime256v1");
	const page = Buffer.from(askingPage(HUB(), keys.generateKeys("base64url")));
	host.link.on("message", (data: Buffer, binary) => {
		const message = binary ? undefined : parseHubMessage(data.toString("utf8"));
		if (message?.type !== "connection_open" || message.kind !== "http") return;
		// Pi's sign-in route goes on to the page its script reads.
		const isDoor = message.request.path.startsWith("/_pi-roam/sign-in/");
		host.answer(message.connection_id, 200, [["content-type", "text/html"]]);
		const on = `<script>location.replace(new URLSearchParams(location.hash.slice(1)).get("route"))</script>`;
		host.send(message.connection_id, isDoor ? Buffer.from(on) : page);
		host.end(message.connection_id);
	});
}

/** What no browser of a test has: a push service. Each registration gets an address that says whose it is. */
const PUSH_SERVICE = `
const kept = (scope) => localStorage.getItem("push " + scope);
const of = (scope) => ({
	toJSON: () => ({ endpoint: "https://push.example.com/" + new URL(scope).pathname, keys: { p256dh: "BA", auth: "AA" } }),
	unsubscribe: async () => { localStorage.removeItem("push " + scope); return true; },
});
Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { get() {
	const { scope, active } = this;
	return {
		getSubscription: async () => kept(scope) === null ? null : of(scope),
		subscribe: async ({ userVisibleOnly, applicationServerKey }) => {
			if (!userVisibleOnly || active === null) throw new Error("bad options");
			if ((kept(scope) ?? applicationServerKey) !== applicationServerKey) throw new Error("another key");
			localStorage.setItem("push " + scope, applicationServerKey);
			return of(scope);
		},
	};
} });`;

/** What someone answers the browser when it asks. The test looks at how often, and whether within a press. */
const PERSON = `
window.asked = [];
const real = Object.getOwnPropertyDescriptor(Notification, "permission").get.bind(Notification);
Object.defineProperty(Notification, "permission", { get: () => real() === "granted" ? "granted" : window.said ?? "default" });
Notification.requestPermission = async () => {
	asked.push(navigator.userActivation.isActive);
	const answer = await window.answerTo();
	if (answer !== "dismissed") window.said = answer;
	return answer === "dismissed" ? "default" : answer;
};`;

let nextAnswer: "granted" | "denied" | "dismissed" = "granted";

async function newApp(): Promise<Page> {
	const page = await startApp(HUB());
	await page.context().exposeBinding("answerTo", async () => {
		if (nextAnswer === "granted") await page.context().grantPermissions(["notifications"], { origin: HUB() });
		return nextAnswer;
	});
	await page.context().addInitScript({
		content: `if (location.origin === ${JSON.stringify(HUB())}) { ${PUSH_SERVICE} ${PERSON} }`,
	});
	return page;
}

const pi = (page = app) => page.frames()[1] as Frame;
/** Waits until the app shows the Pi's page at `url`, and is still the app. */
const shows = async (url: string, page = app) => {
	await expect.poll(() => pi(page)?.url(), { timeout: 15_000 }).toBe(url);
	await pi(page).locator("#on").waitFor();
	expect(new URL(page.url()).pathname).toBe("/app");
};
const heard = (page = app) => pi(page).evaluate(() => (window as unknown as { heard: Said[] }).heard);
type Said = { kind: string; name?: string; opens?: string; standing?: string; address?: object; why?: string };
/** What the page in the frame hears next once `act` is done. */
const next = async (act: () => Promise<unknown>, page = app): Promise<Said | undefined> => {
	const { length } = await heard(page);
	await act();
	await expect.poll(async () => (await heard(page)).length).toBeGreaterThan(length);
	return (await heard(page))[length];
};
const say = (message: object, page = app) =>
	pi(page).evaluate((said) => (window as unknown as { ask: (said: object) => void }).ask(said), message);
const hello = (page = app) => next(() => say({ kind: "hello" }, page), page);
const press = (id: "on" | "off", page = app) => next(() => pi(page).locator(`#${id}`).click(), page);
/** Whose registrations there are, by the Pis' ids. */
const on = (page = app) =>
	page.evaluate(async () =>
		(await navigator.serviceWorker.getRegistrations()).map(({ scope }) => new URL(scope).pathname).sort(),
	);
const foldersOf = (...hosts: ScriptedHost[]) => hosts.map(({ id }) => workerFolder(id)).sort();
const shownBy = (host: ScriptedHost) =>
	app.evaluate(
		async (folder) =>
			((await (await navigator.serviceWorker.getRegistration(folder))?.getNotifications()) ?? []).map(
				({ title }) => title,
			),
		workerFolder(host.id),
	);
/** Opens the app anew at `url`. */
const open = (url: string) => app.goto(HUB() + appAt(url));

/** The browser's numbers for the registrations, by their folders. The newest of each: one that ended had a lower one. */
const numbers = new Map<string, number>();
let devTools: CDPSession;

/** Hands `host`'s service worker a push, as the browser does once it decrypted it. */
async function deliver(host: ScriptedHost, navigate: string, tag = "build", place = "1"): Promise<void> {
	const notification = { title: tag, body: "Done.", navigate, tag, data: { tag, place } };
	await devTools.send("ServiceWorker.deliverPushMessage", {
		origin: HUB(),
		registrationId: String(numbers.get(workerFolder(host.id))),
		data: JSON.stringify({ web_push: 8030, notification }),
	});
	// Whoever asks Chrome on a Mac for the list before the system has the new one makes it forget that.
	await new Promise((resolve) => setTimeout(resolve, 500));
	await expect.poll(() => shownBy(host)).toContain(tag);
}

/** Taps what `host` shows. A worker that ended may still be listed before the one that took its place. Answers the address its service worker opened anew, if it did. */
async function tap(host: ScriptedHost): Promise<string | undefined> {
	const worker = app
		.context()
		.serviceWorkers()
		.findLast((each) => each.url().includes(encodeURIComponent(host === mac ? MAC() : VPS())));
	return worker?.evaluate(async () => {
		// In a service worker, whose names a page's types don't have.
		const self = globalThis as unknown as {
			registration: ServiceWorkerRegistration;
			clients: { openWindow: (url: string) => Promise<unknown> };
			WindowClient: { prototype: { focus: () => Promise<unknown> } };
			dispatchEvent: (event: Event) => void;
			ExtendableEvent: { prototype: { waitUntil: (work: Promise<unknown>) => void } };
		};
		let opened: string | undefined;
		// Both need a person's tap.
		self.clients.openWindow = async (url) => {
			opened = url;
		};
		self.WindowClient.prototype.focus = async () => {};
		const [notification] = await self.registration.getNotifications();
		const event = new (
			globalThis as unknown as { NotificationEvent: new (name: string, init: object) => Event }
		).NotificationEvent("notificationclick", { notification });
		let work: Promise<unknown> | undefined;
		Object.defineProperty(event, "waitUntil", {
			value: (one: Promise<unknown>) => {
				work = one;
			},
		});
		self.dispatchEvent(event);
		await work;
		return opened;
	});
}

beforeAll(async () => {
	const port = await freePort();
	provider = await startProvider(`http://hub.gangway.localhost:${port}/api/auth/callback/one`, {
		guest: { sub: "1", email: "guest@example.com", email_verified: true },
	});
	hub = await testHub(
		{
			HUB_URL: `http://hub.gangway.localhost:${port}`,
			PI_DOMAIN: "gangway.localhost",
			LISTEN: `127.0.0.1:${port}`,
			SIGN_IN: "one",
			...providerEnv("one", provider.discoveryUrl),
		},
		undefined,
		buildPages(),
	);
	owner = await ownerBrowser(hub);
	const connected = async (name: string) => {
		const host = await connectHost(hub, owner, name);
		await host.connect();
		answers(host);
		return host;
	};
	mac = await connected("Mac");
	vps = await connected("VPS");
	attic = await connected("Attic");
	app = await newApp();
	devTools = await app.context().newCDPSession(app);
	devTools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
		for (const { registrationId, scopeURL } of registrations) {
			const { pathname } = new URL(scopeURL);
			numbers.set(pathname, Math.max(Number(registrationId), numbers.get(pathname) ?? 0));
		}
	});
	await devTools.send("ServiceWorker.enable");
	await app.goto(await makeOwnerLink(hub.settings));
});

afterAll(async () => {
	await app?.context().close();
	await hub?.stop();
	provider?.stop();
});

describe("the switch in a Pi's own settings", () => {
	it("asks nobody and leaves nothing before it is pressed", async () => {
		await open(MAC());
		await shows(`${MAC()}/`);
		expect(await hello()).toEqual({
			version: 1,
			kind: "hello",
			name: "Mac",
			opens: `${HUB()}/app?show=`,
			standing: "notAsked",
		});
		expect(await app.evaluate("asked")).toEqual([]);
		expect(await on()).toEqual([]);
	});

	it("asks nobody for a page that asks by itself", async () => {
		await open(`${MAC()}/?asks`);
		await shows(`${MAC()}/?asks`);
		await expect.poll(() => heard()).toContainEqual({ version: 1, kind: "refused", ask: 100, why: "failed" });
		expect(await app.evaluate("asked")).toEqual([]);
		await open(MAC());
		await shows(`${MAC()}/`);
	});

	it("asks for the app within the press, and says when the person didn't answer", async () => {
		nextAnswer = "dismissed";
		expect(await press("on")).toMatchObject({ kind: "refused", ask: 1, why: "dismissed" });
		expect(await app.evaluate("asked")).toEqual([true]);
		expect(await hello()).toMatchObject({ standing: "notAsked" });
	});

	it("says that they were denied, and leaves nothing", async () => {
		nextAnswer = "denied";
		expect(await press("on")).toMatchObject({ kind: "refused", ask: 2, why: "denied" });
		expect(await hello()).toMatchObject({ standing: "denied" });
		expect(await on()).toEqual([]);
		// They allowed them in the browser's settings later.
		await app.evaluate("window.said = undefined");
	});

	it("turns on, off and on again", async () => {
		nextAnswer = "granted";
		const address = { endpoint: `https://push.example.com/${workerFolder(mac.id)}`, p256dh: "BA", auth: "AA" };
		expect(await press("on")).toMatchObject({ kind: "turnedOn", ask: 3, address });
		expect(await on()).toEqual(foldersOf(mac));
		expect(await press("off")).toMatchObject({ kind: "turnedOff", ask: 4 });
		expect(await on()).toEqual([]);
		expect(await press("on")).toMatchObject({ kind: "turnedOn", ask: 5, address });
		// At its start a page says so again.
		expect(await press("on")).toMatchObject({ kind: "turnedOn", ask: 6, address });
		expect(await hello()).toMatchObject({ standing: "allowed" });
	});

	it("is each Pi's own, and the person was asked for all of them", async () => {
		await open(VPS());
		await shows(`${VPS()}/`);
		expect(await press("on")).toMatchObject({ kind: "turnedOn" });
		expect(await app.evaluate("asked")).toEqual([]);
		expect(await on()).toEqual(foldersOf(mac, vps));
		await press("off");
		expect(await on()).toEqual(foldersOf(mac));
		await press("on");
	});
});

describe("a tap", () => {
	/** Gone once the page it is on loaded anew. */
	const mark = (where: Page | Frame) => where.evaluate("window.marked = true; undefined");
	const isMarked = (where: Page | Frame) => where.evaluate("window.marked === true");

	it("goes to its page in the Pi that is open, which stays as it is", async () => {
		await mark(app);
		await mark(pi());
		await deliver(vps, HUB() + appAt(`${VPS()}/at/w/1?a=b`));
		expect(await tap(vps)).toBeUndefined();
		await shows(`${VPS()}/at/w/1?a=b`);
		expect([await isMarked(app), await isMarked(pi())]).toEqual([true, true]);
		expect(await shownBy(vps)).toEqual([]);
	});

	it("moves the frame there from another Pi, and the app stays", async () => {
		await deliver(mac, HUB() + appAt(`${MAC()}/at/w/2`));
		expect(await tap(mac)).toBeUndefined();
		await shows(`${MAC()}/at/w/2`);
		expect(await isMarked(app)).toBe(true);
		await expect.poll(() => app.evaluate(() => localStorage.getItem("last"))).toContain("/at/w/2");
	});

	it("moves it too where a Pi had left the frame to a page that isn't one's", async () => {
		await app.evaluate(() => {
			(document.querySelector("iframe") as HTMLIFrameElement).src = "about:blank";
		});
		await expect.poll(() => pi().url()).toBe("about:blank");
		await deliver(mac, HUB() + appAt(`${MAC()}/at/w/3`));
		expect(await tap(mac)).toBeUndefined();
		await shows(`${MAC()}/at/w/3`);
	});

	it("opens it from the app's list, and where nothing is open", async () => {
		await app.goto(HUB());
		await app.getByRole("heading", { name: "Your Pis" }).waitFor({ state: "attached" });
		await deliver(mac, HUB() + appAt(`${MAC()}/at/w/4`));
		expect(await tap(mac)).toBeUndefined();
		await shows(`${MAC()}/at/w/4`);

		await deliver(mac, HUB() + appAt(`${MAC()}/at/w/5`));
		const at = await app.context().newPage();
		await app.goto("about:blank");
		const opened = await tap(mac);
		await at.close();
		await app.goto(opened ?? "");
		await shows(`${MAC()}/at/w/5`);
	});

	it("leads to no other site and no other Pi, whatever the push says", async () => {
		for (const [index, url] of [
			"https://evil.example/",
			`https://evil.example${appAt(MAC())}`,
			HUB() + appAt(`${VPS()}/at/w/1`),
			HUB() + appAt("https://evil.example/"),
		].entries()) {
			await deliver(mac, url, `evil ${index}`);
			expect(await tap(mac)).toBeUndefined();
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(pi().url()).toBe(`${MAC()}/at/w/5`);
	});
});

describe("what a page may ask", () => {
	it("takes its own notifications away, and no other Pi's", async () => {
		await deliver(mac, HUB() + appAt(MAC()), "build", "1");
		await deliver(mac, HUB() + appAt(MAC()), "test", "2");
		await deliver(vps, HUB() + appAt(VPS()), "build", "1");
		await say({ kind: "takeAway", over: { places: ["1"] } });
		await expect.poll(() => shownBy(mac)).toEqual(["test"]);
		await say({ kind: "takeAway", over: { tag: "test" } });
		await expect.poll(() => shownBy(mac)).toEqual([]);
		expect(await shownBy(vps)).toEqual(["build"]);
	});

	it("gets only its own subscription, whatever else it says", async () => {
		const key = "B".repeat(87);
		await say({ kind: "turnOff", ask: 50, id: vps.id, pi: VPS(), address: VPS() });
		await expect.poll(() => on()).toEqual(foldersOf(vps));
		const answered = await next(() => say({ kind: "turnOn", ask: 51, key, id: vps.id, pi: VPS() }));
		expect(answered).toMatchObject({ address: { endpoint: `https://push.example.com/${workerFolder(mac.id)}` } });
	});

	it("is a Pi's in the frame, and nobody else's", async () => {
		const before = await on();
		const turnOff = { channel: "pi-notifications", message: { version: 1, kind: "turnOff", ask: 1 } };
		const turnOn = { ...turnOff, message: { ...turnOff.message, kind: "turnOn", key: "B".repeat(87) } };
		// A page that a Pi's page shows, a published one for example, reaches the app as well.
		await pi().evaluate((data) => {
			const inner = document.body.appendChild(document.createElement("iframe"));
			(inner.contentWindow as unknown as { eval: (source: string) => unknown }).eval(
				`top.postMessage(${JSON.stringify(data)}, "*")`,
			);
		}, turnOff);
		await app.evaluate(
			({ both, mac }) => {
				const frame = document.querySelector("iframe")?.contentWindow ?? null;
				for (const [source, origin] of [
					[frame, "https://evil.example"],
					[frame, "null"],
					[frame, location.origin],
					[frame, mac.replace("//mac.", "//fwd--mac--abc.")],
					[frame, mac.replace("//mac.", `//${"0".repeat(32)}.`)],
					[window, mac],
					[null, mac],
				] as const)
					for (const data of both) dispatchEvent(new MessageEvent("message", { source, origin, data }));
			},
			{ both: [turnOff, turnOn], mac: MAC() },
		);
		await new Promise((resolve) => setTimeout(resolve, 500));
		expect(await on()).toEqual(before);
	});
});

describe("a Pi at the hub", () => {
	it("is asked about once for all who want to know at that time", async () => {
		let asked = 0;
		app.on("request", (request) => {
			if (request.url() === `${HUB()}/api/pis`) asked++;
		});
		const { length } = await heard();
		await pi().evaluate(() => {
			for (let count = 0; count < 50; count++)
				(window as unknown as { ask: (said: object) => void }).ask({ kind: "hello" });
		});
		await expect.poll(async () => (await heard()).length).toBe(length + 50);
		expect(asked).toBeLessThan(5);
		app.removeAllListeners("request");
	});

	it("that has a new name is called so at its page's next hello", async () => {
		const renamed = await owner.ask(`${HUB()}/api/hosts/${mac.id}`, {
			...post({ name: "Laptop" }),
			method: "PUT",
		});
		expect(renamed.status).toBe(204);
		expect(await hello()).toMatchObject({ name: "Laptop" });
	});

	it("that was removed while the app was closed notifies no more once that is open", async () => {
		await open(hub.at("attic"));
		await shows(`${hub.at("attic")}/`);
		await press("on");
		expect(await on()).toEqual(foldersOf(mac, vps, attic));
		await app.goto("about:blank");
		await owner.ask(`${HUB()}/api/hosts/${attic.id}`, { method: "DELETE" });
		await open(MAC());
		await shows(`${MAC()}/`);
		await expect.poll(() => on()).toEqual(foldersOf(mac, vps));
	});

	it("that is removed in the list notifies no more at once, nor is turned on in a window that still shows it", async () => {
		const list = await app.context().newPage();
		await list.goto(HUB());
		await list.getByRole("button", { name: "More for Laptop" }).click();
		await list.getByRole("button", { name: "Remove" }).click();
		await list.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await expect.poll(() => on()).toEqual(foldersOf(vps));
		await list.close();
		expect(await press("on")).toMatchObject({ kind: "refused", why: "failed" });
		expect(await on()).toEqual(foldersOf(vps));
	});

	it("isn't turned on while the hub can't say whether it is still theirs", async () => {
		await open(VPS());
		await shows(`${VPS()}/`);
		await press("off");
		await app.route(`${HUB()}/api/pis`, (route) => route.abort());
		expect(await press("on")).toMatchObject({ kind: "refused", why: "failed" });
		await app.unroute(`${HUB()}/api/pis`);
		expect(await press("on")).toMatchObject({ kind: "turnedOn" });
	});
});

describe("signing out", () => {
	it("ends all of them, and a link to the sign-in page none", async () => {
		await app.goto(`${HUB()}/sign-in`);
		await app.getByRole("heading", { name: "Sign in" }).waitFor();
		expect(await on()).toEqual(foldersOf(vps));
		await app.goto(HUB());
		await app.getByRole("button", { name: "owner@example.com" }).click();
		await app.getByRole("button", { name: "Sign out", exact: true }).click();
		await app.waitForURL(`${HUB()}/sign-in`);
		expect(await on()).toEqual([]);
		expect(await app.evaluate(() => localStorage.length)).toBe(0);
	});

	it("elsewhere ends them too, once this browser hears of it", async () => {
		await app.goto(await makeOwnerLink(hub.settings));
		await open(VPS());
		await shows(`${VPS()}/`);
		await press("on");
		expect(await on()).toEqual(foldersOf(vps));
		await app.context().request.post(`${HUB()}/api/sign-out`, { headers: { origin: HUB() } });
		await app.goto(`${HUB()}/app`);
		await app.waitForURL(/\/sign-in\?/);
		expect(await on()).toEqual([]);
	});

	it("leaves nothing to turn on in a window that is still open", async () => {
		await app.goto(await makeOwnerLink(hub.settings));
		await open(VPS());
		await shows(`${VPS()}/`);
		await app.context().request.post(`${HUB()}/api/sign-out`, { headers: { origin: HUB() } });
		await pi().locator("#on").click();
		await app.waitForURL(/\/sign-in\?/);
		expect(await on()).toEqual([]);
	});
});

it("works for a guest with an email, at the Pis they have", async () => {
	await vps.report(["guest@example.com"]);
	const guest = await newApp();
	await guest.goto(HUB());
	await signIn(guest, "guest");
	await guest.goto(HUB() + appAt(VPS()));
	await shows(`${VPS()}/`, guest);
	expect(await hello(guest)).toMatchObject({ name: "VPS", standing: "notAsked" });
	expect(await press("on", guest)).toMatchObject({ kind: "turnedOn" });
	expect(await on(guest)).toEqual(foldersOf(vps));
	// No longer let in: the list is empty, and so is the browser.
	await vps.report([]);
	await guest.goto(`${HUB()}/app`);
	await guest.waitForURL(`${HUB()}/`);
	await expect.poll(() => on(guest)).toEqual([]);

	// Someone else signs in without their signing out.
	await vps.report(["guest@example.com"]);
	await guest.goto(HUB() + appAt(VPS()));
	await shows(`${VPS()}/`, guest);
	await press("on", guest);
	expect(await on(guest)).toEqual(foldersOf(vps));
	await guest.goto(await makeOwnerLink(hub.settings));
	expect(await on(guest)).toEqual([]);
	await guest.context().close();
});

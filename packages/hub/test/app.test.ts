// The hub on a home screen: what a phone asks for without cookies, and what the hub's frame may show. As a browser would
// ask; what one then shows is in `test/domain.test.ts`.

import { SIGN_IN_ROUTE } from "@gangway/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appAt, shownAt } from "../src/features/app/contract.ts";
import { saidIn } from "../src/features/app/web/bridge.ts";
import { Browser } from "./support/browser.ts";
import { connectHost, onceGivenUp, ownerBrowser, type TestHub, testHub } from "./support/hub.ts";
import type { ScriptedHost } from "./support/scripted-host.ts";
import { publish } from "./support/upload.ts";

let hub: TestHub;
let owner: Browser;
let mac: ScriptedHost;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	await mac.connect();
});
afterAll(() => hub.stop());

const url = (path: string) => hub.settings.hub + path;
const INTO_FRAME = { "sec-fetch-site": "same-site", "sec-fetch-dest": "iframe" };
const policyOf = (page: { readonly headers: object }) =>
	String((page.headers as Record<string, unknown>)["content-security-policy"]);

describe("a home screen gets, without cookies,", () => {
	type Icon = { readonly src: string; readonly sizes: string; readonly purpose: string };
	type Manifest = { readonly name: string; readonly start_url: string; readonly icons: readonly Icon[] };

	/** The manifest at `origin`, once each icon in it was found to be as large as it says. */
	const manifestAt = async (origin: string): Promise<Manifest> => {
		const phone = new Browser(hub.port);
		const answer = await phone.ask(`${origin}/manifest.webmanifest`);
		expect(answer).toMatchObject({
			status: 200,
			headers: { "content-type": "application/manifest+json", "cache-control": "no-store" },
		});
		const manifest: Manifest = JSON.parse(answer.body);
		const touch = { src: "/icons/apple-touch-icon.png", sizes: "180x180", purpose: "any" };
		for (const { src, sizes } of [...manifest.icons, touch]) {
			const icon = await phone.open(origin + src);
			const chunks: Buffer[] = [];
			for await (const chunk of icon) chunks.push(chunk);
			const png = Buffer.concat(chunks);
			expect(icon.headers["content-type"], src).toBe("image/png");
			expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, src).toBe(sizes);
		}
		expect(manifest.icons.map(({ purpose }) => purpose)).toContain("maskable");
		return manifest;
	};

	it("the hub's own, which starts with the Pi that was open last", async () => {
		expect(await manifestAt(hub.settings.hub)).toMatchObject({ name: "Gangway", start_url: "/app" });
	});

	it("Pi's own at a Pi's address, and nothing else there: the Pi never hears of it", async () => {
		expect(await manifestAt(hub.at("mac"))).toMatchObject({ name: "Pi Roam", start_url: "/" });
		const phone = new Browser(hub.port);
		for (const path of ["/", "/sw.js", "/icons", "/icons/", "/icons/other.png", "/icons/..%2fsw.js", "/tokens.css"])
			expect((await phone.ask(hub.at("mac") + path)).status, path).toBe(401);
		expect(mac.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
		// The same where there is no Pi: it tells a stranger nothing.
		expect((await phone.ask(`${hub.at("nobody")}/manifest.webmanifest`)).status).toBe(200);
	});
});

describe("the hub's frame", () => {
	it("is on one page, and shows addresses below the domain alone", async () => {
		const app = await owner.load(url("/app"));
		expect(app.url).toBe(url("/app"));
		expect(policyOf(app)).toContain(`frame-src ${hub.at("*")}`);
		expect(policyOf(app)).toContain("frame-ancestors 'none'");
		expect(policyOf(await owner.load(url("/")))).not.toContain("frame-src");
	});

	it("is a way into a Pi as a tab is, for the hub alone to show", async () => {
		const browser = await ownerBrowser(hub);
		const loading = browser.load(`${hub.at("mac")}/w/a`, INTO_FRAME);
		const { connection_id: channel } = await mac.opened(`/_pi-roam/sign-in/${SIGN_IN_ROUTE}/`);
		mac.answer(channel, 200, [["content-security-policy", "default-src 'self'"]]);
		mac.end(channel);
		const page = await loading;
		expect(page.url).toContain("route=%2Fw%2Fa");
		expect(policyOf(page)).toBe(`default-src 'self', frame-ancestors 'self' ${hub.settings.hub}`);
	});

	it("is none for a page of another site", async () => {
		const browser = await ownerBrowser(hub);
		const from = { ...INTO_FRAME, "sec-fetch-site": "cross-site" };
		expect((await browser.load(hub.at("mac"), from)).status).toBe(403);
		expect((await browser.load(url("/open?at=mac"), from)).status).toBe(403);
	});

	it("shows neither a dev server nor a published page", async () => {
		const page = await publish(hub, mac);
		expect((await owner.load(page.address)).status).toBe(200);
		for (const address of [hub.at("fwd--mac--abc"), page.address])
			expect((await owner.load(address, INTO_FRAME)).status, address).toBe(403);
	});

	it("is left for whatever else is the hub's, and by whoever has to sign in", async () => {
		const stranger = new Browser(hub.port);
		for (const [browser, path] of [
			[owner, "/"],
			[owner, "/app"],
			[owner, "/sign-in"],
			[owner, "/no-such-page"],
			[stranger, `/open?${new URLSearchParams({ at: "mac", state: "0".repeat(64), to: "/" })}`],
		] as const) {
			const page = await browser.load(url(path), INTO_FRAME);
			expect(page.url, path).toBe(url(path));
			expect(page.body, path).toContain("top.location.reload()");
			expect(policyOf(page), path).toContain("frame-ancestors 'self'");
		}
		expect((await stranger.load(hub.at("mac"), INTO_FRAME)).body).toContain("top.location.reload()");
	});

	it("shows why a Pi doesn't open, with a way to the others that leaves it", async () => {
		await connectHost(hub, owner, "Attic");
		const offline = await onceGivenUp(async () => {
			await owner.load(hub.at("attic"), INTO_FRAME);
			return owner.load(hub.at("attic"), INTO_FRAME);
		});
		const gone = await owner.load(hub.at("nobody"), INTO_FRAME);
		for (const [page, text] of [
			[offline, "Attic is offline"],
			[gone, "Nothing here"],
		] as const) {
			expect(page.body).toContain(text);
			expect(page.body).toContain(`<a href="${hub.settings.hub}" target="_top">Your Pis</a>`);
			expect(policyOf(page)).toContain(`frame-ancestors ${hub.settings.hub}`);
		}
	});
});

describe("the app's page", () => {
	it("finds the address it is to show in its own", () => {
		const address = "https://mac.example.com";
		expect(shownAt(new URL(appAt(address), hub.settings.hub).search)).toBe(address);
		expect(shownAt("")).toBeNull();
	});

	it("hears from Pi's bridge what it uses, and nothing that isn't as it should be", () => {
		const said = (message: object, channel = "pi-host") => saidIn({ channel, message });
		const hello = { kind: "hello", version: 1, appearance: "dark" };
		expect(said(hello)).toEqual(hello);
		expect(said({ kind: "route", version: 1, key: "/w/a?b=1", title: "", entry: "push" })).toMatchObject({
			key: "/w/a?b=1",
		});
		expect(said({ kind: "appearance", version: 1, preference: "light" })).toBeTruthy();
		for (const message of [
			{ ...hello, version: 2 },
			{ ...hello, appearance: "pink" },
			{ kind: "route", version: 1, key: 1 },
			{ kind: "route", version: 1, key: "/".repeat(10_000) },
			{ kind: "ready", version: 1, sequence: 1 },
			{},
		])
			expect(said(message), JSON.stringify(message)).toBeUndefined();
		expect(said(hello, "other")).toBeUndefined();
		for (const data of [undefined, null, "hello", 1, []]) expect(saidIn(data)).toBeUndefined();
	});
});

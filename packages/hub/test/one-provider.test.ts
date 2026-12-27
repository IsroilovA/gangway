// A hub with one provider: people go straight to it, and one who signed out stays out although it still knows them.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { Browser, type Page } from "./support/browser.ts";
import { connectHost, ownerBrowser, post, proveAs, providerEnv, type TestHub, testHub, visit } from "./support/hub.ts";
import type { ScriptedHost } from "./support/scripted-host.ts";

let hub: TestHub;
let provider: LocalProvider;
let mac: ScriptedHost;

const HOUR = 3600;

beforeAll(async () => {
	const port = await freePort();
	const people = {
		owner: { sub: "1", email: "owner@example.com", email_verified: true },
		eve: { sub: "2", email: "eve@example.com", email_verified: false },
	};
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, people, HOUR);
	hub = await testHub({
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one",
		...providerEnv("one", provider.discoveryUrl),
	});
	mac = await connectHost(hub, await ownerBrowser(hub), "Mac");
	await mac.connect();
});

afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});

const url = (path: string) => hub.settings.hub + path;
const isIn = async (browser: Browser) => (await browser.ask(url("/api/me"))).status === 200;
const isAtProvider = (page: Page) => page.url.startsWith(new URL(provider.discoveryUrl).origin);

/** A browser the owner is signed in with, which the provider knows too. */
async function knownBrowser(): Promise<Browser> {
	const browser = new Browser(hub.port);
	expect((await proveAs(browser, await browser.load(url("/")), "owner")).url).toBe(url("/"));
	return browser;
}

/** That `browser` is out and stays so wherever it goes, until its person presses the button. */
async function staysOut(browser: Browser): Promise<void> {
	for (const address of [url("/sign-in"), url("/"), `${hub.at("mac")}/`, url("/connect"), `${hub.at("mac")}/`]) {
		const page = await browser.load(address);
		expect([new URL(page.url).origin, new URL(page.url).pathname]).toEqual([hub.settings.hub, "/sign-in"]);
	}
	expect(await isIn(browser)).toBe(false);
	const { body } = await browser.ask(url("/api/sign-in"), post({ provider: "one", next: "/connect" }));
	// The provider asks nothing: it would have let them back in all along.
	expect((await browser.load(JSON.parse(body).url)).url).toBe(url("/connect"));
	expect(await isIn(browser)).toBe(true);
}

describe("signing out, while the provider still knows the person,", () => {
	it("holds at the hub", async () => {
		const browser = await knownBrowser();
		expect((await browser.ask(url("/api/sign-out"), post())).status).toBe(204);
		await staysOut(browser);
		// Again, in a browser that has been through it.
		expect((await browser.ask(url("/api/sign-out"), post())).status).toBe(204);
		await staysOut(browser);
	});

	it("holds everywhere", async () => {
		const [here, there] = [await knownBrowser(), await knownBrowser()];
		expect((await here.ask(url("/api/sign-out/everywhere"), post())).status).toBe(204);
		await staysOut(here);
		await staysOut(there);
	});

	it("holds in Pi, also where its page loads itself again before the hub was reached", async () => {
		const browser = await knownBrowser();
		await visit(hub, browser, mac, "mac");
		const left = await browser.ask(`${hub.at("mac")}/__leave`, { headers: { "sec-fetch-site": "same-origin" } });
		expect(left.headers.location).toBe(hub.settings.hub);
		await staysOut(browser);
	});
});

describe("someone who comes to sign in", () => {
	it("goes straight to the provider, and back to the page they wanted", async () => {
		const browser = new Browser(hub.port);
		const form = await browser.load(url("/connect?code=ABCD-EFGH"));
		expect(isAtProvider(form)).toBe(true);
		expect((await proveAs(browser, form, "owner")).url).toBe(url("/connect?code=ABCD-EFGH"));
		expect(await isIn(browser)).toBe(true);
	});

	it("never goes on to another site", async () => {
		const browser = new Browser(hub.port);
		const form = await browser.load(url(`/sign-in?${new URLSearchParams({ next: "https://evil.example/" })}`));
		expect((await proveAs(browser, form, "owner")).url).toBe(url("/"));
	});

	it("is told why they were refused, also where the provider sends them back at once", async () => {
		const browser = new Browser(hub.port);
		const refused = await proveAs(browser, await browser.load(url("/connect")), "eve");
		// The second time it asks nothing. `load` would give up on a circle.
		for (const page of [refused, await browser.load(url("/connect"))]) {
			const { origin, pathname, searchParams } = new URL(page.url);
			expect([origin, pathname]).toEqual([hub.settings.hub, "/sign-in"]);
			expect([searchParams.get("error"), searchParams.get("next")]).toEqual(["email_not_verified", "/connect"]);
		}
	});

	it("has twenty tries a minute, and then the page", async () => {
		const browser = new Browser(hub.port);
		const seen: number[] = [];
		for (let count = 0; count < 21; count++)
			seen.push((await browser.ask(url("/sign-in"), { headers: { accept: "text/html" } })).status);
		expect(seen).toEqual([...Array(20).fill(303), 200]);
	});
});

describe("the page shows", () => {
	const away = "http://127.0.0.1:1/";
	it.each([
		["no provider", {}, null],
		["several", { SIGN_IN: "one,two", ...providerEnv("one", away), ...providerEnv("two", away) }, null],
		["one that is down", { SIGN_IN: "one", ...providerEnv("one", away) }, "provider_silent"],
	])("with %s", async (_what, env, error) => {
		const other = await testHub(env);
		const page = await new Browser(other.port).load(`${other.settings.hub}/connect`);
		const { pathname, searchParams } = new URL(page.url);
		expect([pathname, searchParams.get("next"), searchParams.get("error")]).toEqual(["/sign-in", "/connect", error]);
		expect(page.body).toContain("the hub's page");
		await other.stop();
	});
});

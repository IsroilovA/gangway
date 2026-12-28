// What a browser keeps for whoever was signed in goes with the first page after that sign-in is over, whichever way it
// ended. What browsers then do is in `test/notifications.test.ts`.

import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { makeOwnerLink } from "../src/features/sign-in/owner-link.ts";
import { Browser } from "./support/browser.ts";
import { connectHost, ownerBrowser, post, providerEnv, signInAt, type TestHub, testHub, visit } from "./support/hub.ts";
import type { ScriptedHost } from "./support/scripted-host.ts";

let hub: TestHub;
let provider: LocalProvider;
let mac: ScriptedHost;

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
	mac = await connectHost(hub, await ownerBrowser(hub), "Mac");
	await mac.connect();
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});

const url = (path: string) => hub.settings.hub + path;
const SESSION = "__Host-hub.session_token";
/** Whether the hub's answer to a page load at `path` clears what `browser` keeps. Redirects are answers too. */
const clears = async (browser: Browser, path = "/") => {
	const headers = { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
	const answer = await browser.ask(path.startsWith("http") ? path : url(path), { headers });
	expect(answer.headers["clear-site-data"] ?? '"storage"').toBe('"storage"');
	return answer.headers["clear-site-data"] !== undefined;
};
const signOut = (browser: Browser, path = "") => browser.ask(url(`/api/sign-out${path}`), post());
const hubCookies = (browser: Browser) => browser.cookies.get(new URL(hub.settings.hub).host);

it.each([
	["at the hub", (browser: Browser) => signOut(browser)],
	["everywhere, from another browser", async () => signOut(await ownerBrowser(hub), "/everywhere")],
	[
		"in a Pi",
		async (browser: Browser) => {
			await visit(hub, browser, mac, "mac");
			await browser.ask(`${hub.at("mac")}/__leave`, { headers: { "sec-fetch-site": "same-origin" } });
		},
	],
])("goes after signing out %s, and the cookie stays", async (_where, leave) => {
	const browser = await ownerBrowser(hub);
	await leave(browser);
	expect(await clears(browser)).toBe(true);
	expect(await clears(browser, "/sign-in")).toBe(true);
	// By it the hub knows not to send them straight back in.
	expect(hubCookies(browser)?.get(SESSION)).toBeDefined();
});

it("goes once the sign-in ran out", async () => {
	const browser = await ownerBrowser(hub);
	vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 3600_000 });
	expect(await clears(browser).finally(() => vi.useRealTimers())).toBe(true);
});

it("goes with the answer that signs someone else in over it, and only then", async () => {
	const guest = new Browser(hub.port);
	await signInAt(hub, guest, "one", "bob");
	expect(await clears(guest)).toBe(false);
	const before = hubCookies(guest)?.get(SESSION);
	expect(await clears(guest, await makeOwnerLink(hub.settings))).toBe(true);
	expect(hubCookies(guest)?.get(SESSION)).not.toBe(before);
	expect(await clears(guest)).toBe(false);
});

it("stays for someone who is signed in, wherever a link leads them, and there is none for a stranger", async () => {
	const browser = await ownerBrowser(hub);
	for (const path of ["/", "/sign-in", "/sign-in?error=failed", "/app", "/nowhere", "/join"])
		expect(await clears(browser, path), path).toBe(false);
	expect(await clears(new Browser(hub.port), "/sign-in")).toBe(false);
	// The first sign-in of a browser takes nothing's place.
	expect(await clears(new Browser(hub.port), await makeOwnerLink(hub.settings))).toBe(false);
	// Only a page: what a page asks for is no end of anything.
	await signOut(browser);
	expect((await browser.ask(url("/api/me"))).headers["clear-site-data"]).toBeUndefined();
});

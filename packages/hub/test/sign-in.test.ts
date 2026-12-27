// Signing in at a real OIDC provider and by the owner's link, as `docs/proofs/sign-in.md` specifies it.

import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { createAuth } from "../src/features/sign-in/auth.ts";
import { migrate } from "../src/features/sign-in/migrate.ts";
import { makeOwnerLink } from "../src/features/sign-in/owner-link.ts";
import { Browser } from "./support/browser.ts";
import { OWNER, ownerBrowser, post, providerEnv, signInAt, type TestHub, testHub } from "./support/hub.ts";

let hub: TestHub;
const providers: Record<string, LocalProvider> = {};
const silent = createServer();

beforeAll(async () => {
	const port = await freePort();
	const people = {
		owner: { sub: "1", email: "Owner@Example.com", email_verified: true },
		eve: { sub: "2", email: "eve@example.com", email_verified: true },
		unverified: { sub: "3", email: OWNER, email_verified: false },
		quiet: { sub: "4", email: OWNER },
	};
	for (const id of ["one", "two", "cloudflare"])
		providers[id] = await startProvider(`http://hub.localhost:${port}/api/auth/callback/${id}`, people);
	const silentPort = await freePort();
	await new Promise<void>((resolve) => silent.listen(silentPort, "127.0.0.1", resolve));
	const env = {
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one,two,cloudflare,silent",
		...providerEnv("one", providers.one?.discoveryUrl ?? ""),
		...providerEnv("two", providers.two?.discoveryUrl ?? ""),
		...providerEnv("cloudflare", providers.cloudflare?.discoveryUrl ?? ""),
		...providerEnv("silent", `http://127.0.0.1:${silentPort}/`),
	};
	// The real one is known by its address, which is none of this computer's.
	hub = await testHub(env, (settings) => ({
		...settings,
		providers: settings.providers.map((each) =>
			each.id === "cloudflare" && each.kind === "oidc" ? { ...each, kind: "cloudflare" } : each,
		),
	}));
});

afterAll(async () => {
	await hub?.stop();
	silent.close();
	for (const { stop } of Object.values(providers)) stop();
});

const signIn = (browser: Browser, id: string, name: string, next?: string) => signInAt(hub, browser, id, name, next);

/** Runs `act` while `hub` has nobody in it. */
async function onFreshHub(act: () => Promise<void>): Promise<void> {
	const database = () => new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
	const clear = database();
	for (const table of ["session", "account", "user", "verification"]) clear.exec(`DELETE FROM "${table}"`);
	clear.close();
	await act();
}

const me = (browser: Browser) => browser.ask(`${hub.settings.hub}/api/me`);

const rows = (table: string): number => {
	const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
	const { count } = database.prepare(`SELECT count(*) AS count FROM "${table}"`).get() as { count: number };
	database.close();
	return count;
};

describe("signing in", () => {
	it("lets in the owner, and leads on to where they wanted to go", async () => {
		const browser = new Browser(hub.port);
		const page = await signIn(browser, "one", "owner", "/connect?code=ABCD-EFGH");
		expect(page.url).toBe(`${hub.settings.hub}/connect?code=ABCD-EFGH`);
		expect(JSON.parse((await me(browser)).body)).toMatchObject({ email: OWNER, owner: true });
	});

	it("is one person at every provider, first and returning", async () => {
		for (const id of ["one", "two", "one"])
			expect((await signIn(new Browser(hub.port), id, "owner")).status).toBe(200);
		expect([rows("user"), rows("account")]).toEqual([1, 2]);
	});

	it.each([
		["one", "eve", "not_invited"],
		["one", "unverified", "account_not_linked"],
		["one", "quiet", "account_not_linked"],
		["cloudflare", "unverified", "account_not_linked"],
	])("at %s refuses %s: %s", async (id, name, error) => {
		const before = [rows("user"), rows("account"), rows("session")];
		const browser = new Browser(hub.port);
		const page = await signIn(browser, id, name, "/connect?code=ABCD-EFGH");
		// Whoever tries again as someone else still gets to where they were going.
		const { pathname, searchParams } = new URL(page.url);
		expect([pathname, searchParams.get("error"), searchParams.get("next")]).toEqual([
			"/sign-in",
			error,
			"/connect?code=ABCD-EFGH",
		]);
		expect((await me(browser)).status).toBe(401);
		expect([rows("user"), rows("account"), rows("session")]).toEqual(before);
	});

	it("believes Cloudflare, which says nothing about it", async () => {
		const browser = new Browser(hub.port);
		await signIn(browser, "cloudflare", "quiet");
		expect((await me(browser)).status).toBe(200);
	});

	it("refuses an account whose email became another's", async () => {
		providers.two?.people.set("owner", { sub: "1", email: "eve@example.com", email_verified: true });
		expect((await signIn(new Browser(hub.port), "two", "owner")).url).toContain("error=not_invited");
	});

	it("never leads to another site", async () => {
		const page = await signIn(new Browser(hub.port), "one", "owner", "https://evil.example/");
		expect(page.url).toBe(`${hub.settings.hub}/`);
	});

	it("keeps none of the provider's tokens", async () => {
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
		const kept = database.prepare("SELECT accessToken, refreshToken, idToken FROM account").all();
		database.close();
		expect(kept.length).toBeGreaterThan(0);
		for (const account of kept) expect(Object.values(account)).toEqual([null, null, null]);
	});

	it("has cookies of its own address alone, which pages can't read", async () => {
		const page = await new Browser(hub.port).ask(
			`${hub.settings.hub}/api/sign-in`,
			post({ provider: "one", next: "/" }),
		);
		const cookies = page.headers["set-cookie"] ?? [];
		expect(cookies.length).toBeGreaterThan(0);
		for (const cookie of cookies) {
			expect(cookie).toMatch(/^__Host-hub/);
			expect(cookie).toMatch(/; Secure/);
			expect(cookie).toMatch(/; HttpOnly/);
			expect(cookie).toMatch(/; Path=\//);
			expect(cookie).not.toMatch(/domain/i);
		}
	});

	it("goes on for others while one provider never answers", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const asked = new Promise<void>((resolve) => silent.once("connection", () => resolve()));
		const stuck = new Browser(hub.port).ask(`${hub.settings.hub}/api/sign-in`, post({ provider: "silent" }));
		expect((await signIn(new Browser(hub.port), "one", "owner")).status).toBe(200);
		expect((await me(await ownerBrowser(hub))).status).toBe(200);
		await asked;
		vi.advanceTimersByTime(15_000);
		vi.useRealTimers();
		expect((await stuck).status).toBe(502);
	});

	it("lets through no other path of Better Auth", async () => {
		const paths = ["sign-in/social", "sign-in/magic-link", "link-social", "update-user", "get-session", "ok"];
		for (const path of paths) {
			const browser = await ownerBrowser(hub);
			expect((await browser.ask(`${hub.settings.hub}/api/auth/${path}`, post({}))).status, path).toBe(404);
			expect((await browser.ask(`${hub.settings.hub}/api/auth/${path}`)).status, path).toBe(404);
		}
	});
});

describe("on a hub nobody signed in at yet", () => {
	// Afterwards Better Auth itself refuses some of these. Here only our gate stands there.
	it.each([
		["one", "unverified"],
		["one", "quiet"],
		["cloudflare", "unverified"],
	])("at %s, %s with the owner's email is refused by the gate", async (id, name) => {
		await onFreshHub(async () => {
			expect((await signIn(new Browser(hub.port), id, name)).url).toContain("error=email_not_verified");
			expect([rows("user"), rows("account"), rows("session")]).toEqual([0, 0, 0]);
		});
	});
});

describe("limits and the log", () => {
	it("one visitor has twenty tries a minute, from all addresses of their network together", async () => {
		const seen: number[] = [];
		for (let count = 0; count < 21; count++) {
			const browser = new Browser(hub.port, `2001:db8:1:1::${count.toString(16)}`);
			seen.push((await browser.ask(`${hub.settings.hub}/api/sign-in`, post({ provider: "none" }))).status);
		}
		expect(seen).toEqual([...Array(20).fill(404), 429]);
		const other = new Browser(hub.port, "2001:db8:1:2::1");
		expect((await other.ask(`${hub.settings.hub}/api/sign-in`, post({ provider: "none" }))).status).toBe(404);
	});

	it("nothing a stranger types gets into the log", async () => {
		const printed = vi.spyOn(console, "error");
		const query = new URLSearchParams({ token: "typed", callbackURL: "https://typed.example\nThe hub is at FAKE" });
		for (const path of ["magic-link/verify", "callback/one", "callback/none"])
			await new Browser(hub.port).ask(`${hub.settings.hub}/api/auth/${path}?${query}`);
		const lines = [...hub.logged, ...printed.mock.calls.flat().map(String)];
		printed.mockRestore();
		for (const line of lines) expect(line).not.toMatch(/typed|FAKE|\n|\?/);
	});
});

describe("the owner's link", () => {
	it("is kept as a hash", async () => {
		const token = new URL(await makeOwnerLink(hub.settings)).searchParams.get("token") ?? "";
		expect(token.length).toBeGreaterThan(20);
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
		const kept = JSON.stringify(database.prepare("SELECT * FROM verification").all());
		database.close();
		expect(kept).not.toContain(token);
	});

	/** Better Auth as the hub sets it up, without the hub before it. */
	async function alone(isExpected = () => true) {
		const database = new DatabaseSync(":memory:");
		const links: string[] = [];
		const problems: string[] = [];
		const auth = createAuth({
			database,
			hub: "https://hub.example.com",
			secret: "s".repeat(32),
			owner: OWNER,
			isExpected,
			onLink: (url) => links.push(url),
			onProblem: (line) => problems.push(line),
		});
		await migrate(auth);
		return { auth, database, links, problems };
	}

	it("lets nobody in who left the list since it was made", async () => {
		let expected = true;
		const { auth, database, links } = await alone(() => expected);
		const make = () => auth.api.signInMagicLink({ body: { email: OWNER, callbackURL: "/" }, headers: new Headers() });
		const follow = () => auth.handler(new Request(links.at(-1) ?? ""));
		const sessions = () => database.prepare("SELECT id FROM session").all().length;
		await make();
		await follow();
		expect(sessions()).toBe(1);
		await make();
		expected = false;
		await follow();
		expect(sessions()).toBe(1);
	});

	it("reports what went wrong without a stranger's words, and prints nothing by itself", async () => {
		const { auth, database, problems } = await alone();
		const printed = vi.spyOn(console, "error");
		const verify = (callbackURL: string) =>
			auth.handler(
				new Request(
					`https://hub.example.com/api/auth/magic-link/verify?${new URLSearchParams({ token: "t", callbackURL })}`,
				),
			);
		await verify("https://typed\nThe hub is at FAKE");
		expect(problems).toEqual(["Invalid callbackURL"]);
		// Any other failure is the front door's to log.
		database.close();
		await expect(verify("/")).rejects.toThrow();
		expect(printed).not.toHaveBeenCalled();
		printed.mockRestore();
	});

	it("works once", async () => {
		const link = await makeOwnerLink(hub.settings);
		const first = new Browser(hub.port);
		await first.load(link);
		expect((await me(first)).status).toBe(200);
		const second = new Browser(hub.port);
		expect((await second.load(link)).url).toContain("/sign-in?error=INVALID_TOKEN");
		expect((await me(second)).status).toBe(401);
	});
});

describe("a sign-in", () => {
	it("ends when its browser signs in anew, or out", async () => {
		const browser = await ownerBrowser(hub);
		const old = new Browser(hub.port);
		for (const [host, jar] of browser.cookies) old.cookies.set(host, new Map(jar));
		expect((await me(old)).status).toBe(200);
		await signIn(browser, "one", "owner");
		expect((await me(old)).status).toBe(401);
		expect((await me(browser)).status).toBe(200);
		expect((await browser.ask(`${hub.settings.hub}/api/sign-out`, post())).status).toBe(204);
		expect((await me(browser)).status).toBe(401);
	});

	it("of someone who is no longer the owner is gone after a restart", async () => {
		const other = await testHub();
		const browser = await ownerBrowser(other);
		Object.assign(other.settings, { owner: "new@example.com" });
		expect((await browser.ask(`${other.settings.hub}/api/me`)).status).toBe(200);
		await other.restart();
		expect((await browser.ask(`${other.settings.hub}/api/me`)).status).toBe(401);
		const database = new DatabaseSync(`${other.settings.dataFolder}/hub.sqlite`, { readOnly: true });
		expect(database.prepare('SELECT * FROM "user"').all()).toEqual([]);
		database.close();
		await other.stop();
	});
});

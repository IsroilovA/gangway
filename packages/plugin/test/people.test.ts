// People who come by one of Pi's invite links, in a running Pi before a real hub: whom it makes, whom it lets in, and what
// the hub hears of it. Their browser's requests are made by hand, as Pi's invite page makes them.

import { DatabaseSync } from "node:sqlite";
import {
	AllPeople,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type PluginName,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { person, owner as piOwner, type TestThings, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { aloneAt } from "../../hub/src/features/door/contract.ts";
import { Browser } from "../../hub/test/support/browser.ts";
import { ownerBrowser, post, providerEnv, signInAt, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { eventually, ScriptedHost } from "../../hub/test/support/scripted-host.ts";
import { INVITE_PATH } from "../../protocol/index.ts";
import { Connection } from "../connection/connection.ts";
import { OWNER } from "../connection/identity.ts";
import { GangwayPeople } from "../people/contract.ts";
import { Guests, PROVIDERS } from "../people/guests.ts";
import { connectPi, online, startPi, type TestPi } from "./support/pi.ts";

const NAMES = ["bob", "ann", "cid", "dan", "eve", "fay"] as const;
type Name = (typeof NAMES)[number];
const emailOf = (name: Name) => `${name}@example.com`;

let hub: TestHub;
let provider: LocalProvider;
let pi: TestPi;

type Context = Ctx<PiRoamPrincipal>;
const inPi = <T>(act: (things: TestThings, ctx: Context) => Promise<T>): Promise<T> =>
	pi.server().host.root(async (ctx) => act(await thingsStore(pi.server().host, ctx), ctx), context);

beforeAll(async () => {
	const port = await freePort();
	const people = NAMES.map((name) => [name, { sub: name, email: emailOf(name), email_verified: true }]);
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, Object.fromEntries(people));
	hub = await testHub({
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one",
		...providerEnv("one", provider.discoveryUrl),
	});
	pi = await startPi();
	await connectPi(pi, hub, await ownerBrowser(hub));
}, 60_000);
afterAll(async () => {
	await pi?.stop();
	await hub?.stop();
	provider?.stop();
});

/** Whom the hub lets in here. */
function told(): string[] {
	const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
	const rows = database.prepare("SELECT id FROM guests ORDER BY id").all() as { id: string }[];
	database.close();
	return rows.map(({ id }) => id);
}
const hears = (names: readonly Name[]) =>
	eventually(() => JSON.stringify(told()) === JSON.stringify(names.map(emailOf)));

/** Pi as the owner has it on their page: Share, and the list of everyone. */
const asOwner = async <T>(act: (own: Context) => Promise<T>): Promise<T> => {
	const client = await pi.server().client(await piOwner(pi.server(), context), context);
	return client.root(act, context);
};
const share = async (own: Context) => {
	const found = withTicks(await own.get(Workspace, { workspace: await inPi(async ({ pi }) => pi) }), "share");
	if (found === undefined) throw new Error("no Share");
	return found;
};

/** A link as the owner makes it in Share, for the whole Pi: what is behind the hub's address of its invite page. */
const makeLink = (asked: { uses?: number; role?: "viewer" | "editor"; expires?: number } = {}) =>
	asOwner(async (own) => {
		const { url, invite } = await (await share(own)).invite({ role: "viewer", ...asked }, own);
		const start = `${hub.at("mac")}${INVITE_PATH}`;
		expect(url.startsWith(start)).toBe(true);
		return { token: url.slice(start.length), invite };
	});

type Used = { readonly token?: string; readonly open?: string; readonly refused?: string; readonly ask?: object };

/** `name` in a browser of their own, signed in at the hub on the way to the link with `token`. */
async function follow(name: Name, token: string): Promise<Browser> {
	const browser = new Browser(hub.port);
	const page = await signInAt(hub, browser, "one", name, `/`);
	expect(page.url).toBe(`${hub.settings.hub}/`);
	const invite = await browser.load(`${hub.at("mac")}${INVITE_PATH}${token}`);
	expect(invite.status).toBe(200);
	expect(invite.headers["referrer-policy"]).toBe("no-referrer");
	return browser;
}

/** What the invite page posts. `as`: the sign-in the browser keeps. */
async function use(browser: Browser, token: string, name?: string, as?: string): Promise<Used> {
	const asking = post({ token, ...(name === undefined ? {} : { name }) });
	const headers = { ...asking.headers, ...(as === undefined ? {} : { authorization: `Bearer ${as}` }) };
	const answer = await browser.ask(`${hub.at("mac")}${INVITE_PATH}`, { ...asking, headers });
	expect([200, 403]).toContain(answer.status);
	return JSON.parse(answer.body);
}

/** Whether `browser` gets into Pi: past the hub, and then signed in as whoever has this email. */
const enters = async (browser: Browser): Promise<boolean> => {
	const answer = await browser.ask(`${hub.at("mac")}/_pi-roam/sign-in/gangway/`, post());
	return answer.status === 200;
};

const personOf = (name: Name) =>
	inPi(async (_things, ctx) =>
		(await ctx.get(SignInFlow, {})).personOf({ provider: PROVIDERS.email, subject: emailOf(name) }, ctx),
	);
const give = (who: PersonId, role: "viewer" | undefined) =>
	inPi(async (things, ctx) => {
		const by = { kind: "plugin", plugin: "test.maker" as PluginName } as const;
		const at = { workspace: things.pi, party: { kind: "person", person: who } } as const;
		if (role === undefined) await things.unsetRole(at, ctx);
		else await things.setRole({ ...at, role, source: by, by }, ctx);
	});
const remove = async (name: Name) => {
	const person = (await personOf(name)) as PersonId;
	await asOwner(async (own) => (await own.get(AllPeople, {})).removePerson({ person }, own));
};

describe("someone who opens a link", () => {
	it("gives their name, and is in with its role on every device before they hear so", async () => {
		const { token } = await makeLink();
		const desk = await follow("bob", token);
		expect(await enters(desk)).toBe(false);
		expect(await use(desk, token)).toEqual({ ask: { note: "" } });
		expect(told()).toEqual([]);
		const { token: kept, open } = await use(desk, token, "Bob");
		expect(told()).toEqual([emailOf("bob")]);
		expect(kept).toBeTypeOf("string");
		expect((await desk.ask(hub.at("mac") + open)).status).toBe(200);
		expect(await enters(desk)).toBe(true);
		const phone = new Browser(hub.port);
		await signInAt(hub, phone, "one", "bob");
		await phone.load(hub.at("mac"));
		expect(await enters(phone)).toBe(true);
		const guests = await inPi(async (_things, ctx) => (await ctx.get(Guests, {})).guests.value);
		expect(guests).toEqual([{ person: await personOf("bob"), who: { by: "email", id: emailOf("bob") } }]);
	});

	it("waits until the hub knows, however long that takes it", async () => {
		const { token } = await makeLink();
		const fay = await follow("fay", token);
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
		database.exec("CREATE TRIGGER away BEFORE INSERT ON guests BEGIN SELECT RAISE(ABORT, 'away'); END");
		const joining = use(fay, token, "Fay");
		await eventually(() => hub.logged.some((line) => line.includes("answering PUT")));
		expect(await Promise.race([joining, new Promise((resolve) => setTimeout(resolve, 200, "waits"))])).toBe("waits");
		database.exec("DROP TRIGGER away");
		database.close();
		hub.logged.length = 0;
		expect((await joining).open).toMatch(/^\/w\//);
		expect(told()).toContain(emailOf("fay"));
		await remove("fay");
		await hears(["bob"]);
	});

	it("gets another one's role as themself, on a device with and without a sign-in of Pi's", async () => {
		const before = await personOf("bob");
		for (const keeps of [true, false]) {
			const { token } = await makeLink({ role: "editor" });
			const browser = await follow("bob", token);
			const own = await browser.ask(`${hub.at("mac")}/_pi-roam/sign-in/gangway/`, post());
			const used = await use(browser, token, undefined, keeps ? JSON.parse(own.body).token : undefined);
			expect(used.open).toMatch(/^\/w\//);
			expect(await personOf("bob")).toBe(before);
		}
		expect(told()).toEqual([emailOf("bob")]);
	});

	it("is told why it doesn't work: used, expired or revoked, and stays out", async () => {
		const { token: used } = await makeLink();
		await use(await follow("ann", used), used, "Ann");
		const { token: revoked, invite } = await makeLink();
		await asOwner(async (own) => (await share(own)).revokeInvite({ invite, removePeople: false }, own));
		const cid = await follow("cid", used);
		for (const token of [used, revoked, `${used}x`, "nonsense", ""])
			expect(await use(cid, token, "Cid"), token).toMatchObject({ refused: "invalid" });
		const { token: short } = await makeLink({ expires: 60_000 });
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
		expect(await use(cid, short, "Cid").finally(() => vi.useRealTimers())).toMatchObject({ refused: "expired" });
		expect(await personOf("cid")).toBeNull();
		expect(told()).toEqual([emailOf("ann"), emailOf("bob")]);
		await cid.load(hub.at("mac"));
		expect(await enters(cid)).toBe(false);
	});

	it("is alone with a link for one, also when two race for it", async () => {
		const { token } = await makeLink();
		const both = [await follow("cid", token), await follow("dan", token)];
		const [one, other] = await Promise.all([
			use(both[0] as Browser, token, "Cid"),
			use(both[1] as Browser, token, "Dan"),
		]);
		expect([one, other].filter(({ open }) => open !== undefined)).toHaveLength(1);
		expect([one, other].filter(({ refused }) => refused === "invalid")).toHaveLength(1);
		const [winner, loser] = one.open === undefined ? (["dan", "cid"] as const) : (["cid", "dan"] as const);
		await hears(["ann", "bob", winner]);
		expect(await enters(both[winner === "cid" ? 0 : 1] as Browser)).toBe(true);
		expect(await enters(both[loser === "cid" ? 0 : 1] as Browser)).toBe(false);
		await remove(winner);
	});

	it("is out when removed, also just as they join, and a new link makes them someone new", async () => {
		const { token } = await makeLink({ uses: 2 });
		const eve = await follow("eve", token);
		const joining = use(eve, token, "Eve");
		await eventually(async () => (await personOf("eve")) !== null);
		const before = await personOf("eve");
		// Their role comes with the person, in one write.
		await remove("eve");
		await joining;
		await hears(["ann", "bob"]);
		expect(await enters(eve)).toBe(false);
		expect(await personOf("eve")).toBeNull();
		expect((await use(eve, token, "Eve")).open).toMatch(/^\/w\//);
		expect(await personOf("eve")).not.toBe(before);
		await hears(["ann", "bob", "eve"]);
		await remove("eve");
	});
});

describe("a link for many", () => {
	it("lets someone in again who was removed, as someone new, until it is revoked", async () => {
		const { token, invite } = await makeLink({ uses: 100 });
		const eve = await follow("eve", token);
		await use(eve, token, "Eve");
		const before = await personOf("eve");
		await remove("eve");
		await hears(["ann", "bob"]);
		expect(await enters(eve)).toBe(false);
		expect((await use(eve, token, "Eve")).open).toMatch(/^\/w\//);
		expect(await personOf("eve")).not.toBe(before);
		expect(await enters(eve)).toBe(true);
		await asOwner(async (own) => (await share(own)).revokeInvite({ invite, removePeople: false }, own));
		await remove("eve");
		await hears(["ann", "bob"]);
		expect(await use(eve, token, "Eve")).toMatchObject({ refused: "invalid" });
		expect(await enters(eve)).toBe(false);
	});
});

describe("someone without an email", () => {
	/** A browser that chose to go on without one, at the invite page of the link with `token`. */
	const alone = async (token: string): Promise<Browser> => {
		const browser = new Browser(hub.port);
		const { url } = await browser.load(`${hub.at("mac")}${INVITE_PATH}${token}`);
		const invite = await browser.load(hub.settings.hub + aloneAt(new URL(url).search));
		expect(invite.url).toBe(`${hub.at("mac")}${INVITE_PATH}#${token}`);
		expect(invite.status).toBe(200);
		return browser;
	};
	const ids = () => told().filter((id) => !id.includes("@"));
	const nobody = () => eventually(() => ids().length === 0);
	const guests = () => inPi(async (_things, ctx) => (await ctx.get(Guests, {})).guests.value);
	const theirs = async () => (await guests()).find(({ who }) => who.by === "admission")?.person as PersonId;
	const removeThem = async () => {
		const person = await theirs();
		await asOwner(async (own) => (await own.get(AllPeople, {})).removePerson({ person }, own));
	};
	const signOut = (browser: Browser, token = "") =>
		browser.ask(`${hub.at("mac")}/_pi-roam/sign-out`, { ...post(), headers: { authorization: `Bearer ${token}` } });

	it("gives their name, and is in with this browser before they hear so, also once it lost Pi's own sign-in", async () => {
		const { token } = await makeLink();
		const browser = await alone(token);
		expect(await enters(browser)).toBe(false);
		expect(await use(browser, token)).toEqual({ ask: { note: "" } });
		expect(ids()).toEqual([]);
		const { open } = await use(browser, token, "Gus");
		expect(ids()).toHaveLength(1);
		expect((await browser.ask(hub.at("mac") + open)).status).toBe(200);
		expect(await enters(browser)).toBe(true);
		expect(await guests()).toContainEqual({ person: await theirs(), who: { by: "admission", id: ids()[0] } });
		// It was for one.
		const late = await alone(token);
		expect(await use(late, token, "Hal")).toMatchObject({ refused: "invalid" });
		await late.load(hub.at("mac"));
		expect(await enters(late)).toBe(false);
	});

	it("is as before after this Pi started anew, and without a role out for as long", async () => {
		const [id] = ids();
		await pi.restart();
		await online(pi);
		expect(ids()).toEqual([id]);
		const person = await theirs();
		await give(person, undefined);
		await nobody();
		await give(person, "viewer");
		await eventually(() => ids()[0] === id);
	});

	it("is out when removed, and someone new by another link", async () => {
		const before = await theirs();
		await removeThem();
		await nobody();
		const { token } = await makeLink();
		const browser = await alone(token);
		await use(browser, token, "Gus");
		expect(await theirs()).not.toBe(before);
	});

	it("is out for good when they sign out, or an owner ends it, at every sign-in of theirs", async () => {
		await removeThem();
		await nobody();
		const { token } = await makeLink({ uses: 2 });
		const browser = await alone(token);
		const { token: kept } = await use(browser, token, "Gus");
		expect((await signOut(browser, kept)).status).toBe(200);
		await nobody();
		expect(await enters(browser)).toBe(false);

		const other = await alone(token);
		await use(other, token, "Hal");
		expect(await enters(other)).toBe(true);
		const [id = ""] = ids();
		await inPi(async (_things, ctx) =>
			(await ctx.get(SignInFlow, {})).revokeIdentity({ provider: PROVIDERS.admission, subject: id }, ctx),
		);
		await nobody();
		expect(await enters(other)).toBe(false);
	});

	it("is alone with a link for one, also when two race for it", async () => {
		const { token } = await makeLink();
		const both = [await alone(token), await alone(token)] as const;
		const used = await Promise.all(both.map((browser, at) => use(browser, token, `Racer ${at}`)));
		expect(used.filter(({ open }) => open !== undefined)).toHaveLength(1);
		await eventually(() => ids().length === 1);
		const inside = [await enters(both[0]), await enters(both[1])];
		expect(inside).toEqual(used.map(({ open }) => open !== undefined));
		await removeThem();
		await nobody();
	});

	it("stays out with a link that was revoked, expired or made up", async () => {
		const { token: revoked, invite } = await makeLink();
		await asOwner(async (own) => (await share(own)).revokeInvite({ invite, removePeople: false }, own));
		const browser = await alone(revoked);
		for (const token of [revoked, `${revoked}x`, "nonsense", ""])
			expect(await use(browser, token, "Ivy"), token).toMatchObject({ refused: "invalid" });
		const { token: short } = await makeLink({ expires: 60_000 });
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
		expect(await use(browser, short, "Ivy").finally(() => vi.useRealTimers())).toMatchObject({ refused: "expired" });
		expect(ids()).toEqual([]);
	});
});

describe("what the hub knows", () => {
	it("follows who has a role, and never says that nobody has while this Pi starts anew", async () => {
		const bob = (await personOf("bob")) as PersonId;
		await give(bob, undefined);
		// The role of the link they first came by is gone with it, being the only one they have.
		await hears(["ann"]);
		await give(bob, "viewer");
		await hears(["ann", "bob"]);
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
		database.exec(
			"CREATE TABLE seen (n INTEGER); CREATE TRIGGER seen AFTER INSERT ON guests BEGIN INSERT INTO seen VALUES (1); END",
		);
		const seen = () => Number(database.prepare("SELECT count(*) AS n FROM seen").get()?.n);
		for (let times = 1; times <= 3; times++) {
			await pi.restart();
			await online(pi);
			await eventually(() => seen() >= times * 2);
			expect(told()).toEqual([emailOf("ann"), emailOf("bob")]);
		}
		// Each start reports once, and names both. One too many would come right after.
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(seen()).toBe(6);
		database.exec("DROP TRIGGER seen; DROP TABLE seen");
		database.close();
	});

	it("is told again when it couldn't take it, and what changed while it was away", async () => {
		const bob = (await personOf("bob")) as PersonId;
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
		database.exec("ALTER TABLE guests RENAME TO away");
		await give(bob, undefined);
		await eventually(() => hub.logged.some((line) => line.includes("answering PUT")));
		database.exec("ALTER TABLE away RENAME TO guests");
		database.close();
		expect(told()).toEqual([emailOf("ann"), emailOf("bob")]);
		await hears(["ann"]);
		await hub.restart(() => give(bob, "viewer"));
		await hears(["ann", "bob"]);
	});
});

describe("rule 6: what this Pi gave through the hub ends with the sign-in there", () => {
	/** This Pi's own sign-ins of one provider, as an open page or a plugin that tells people something sees them. */
	const givenBy = (provider: string, subject?: string) =>
		inPi(async (_things, ctx) => {
			const { items } = await (await ctx.get(SignIns, {})).rows.ofProvider.page({ provider }, 100, ctx);
			return items.filter((row) => subject === undefined || row.subject === subject).map(({ signIn }) => signIn);
		});
	const anns = () => givenBy(PROVIDERS.email, emailOf("ann"));
	/** Ann on one more device, in this Pi too. */
	const device = async (): Promise<Browser> => {
		const browser = new Browser(hub.port);
		await signInAt(hub, browser, "one", "ann");
		await browser.load(hub.at("mac"));
		expect(await enters(browser)).toBe(true);
		return browser;
	};
	const signOut = (browser: Browser, path = "") => browser.ask(`${hub.settings.hub}/api/sign-out${path}`, post());
	const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

	it("for a lost device that never comes back, once they sign out everywhere from another, and for them alone", async () => {
		await device();
		const other = await device();
		expect((await anns()).length).toBeGreaterThanOrEqual(2);
		const owner = await ownerBrowser(hub);
		await owner.load(hub.at("mac"));
		expect(await enters(owner)).toBe(true);
		const kept = await Promise.all([givenBy(OWNER), givenBy("owner"), givenBy(PROVIDERS.admission)]);
		expect(kept[0]).not.toEqual([]);
		await signOut(other, "/everywhere");
		await eventually(async () => (await anns()).length === 0);
		expect(await Promise.all([givenBy(OWNER), givenBy("owner"), givenBy(PROVIDERS.admission)])).toEqual(kept);
		await signOut(owner, "/everywhere");
		await eventually(async () => (await givenBy(OWNER)).length === 0);
		expect(await givenBy("owner")).toEqual(kept[1]);
	});

	it("also when this Pi was away meanwhile, and not for whoever signed in again since", async () => {
		await device();
		const other = await device();
		const [host, secret] = await inPi(async (_things, ctx) => {
			const now = await (await ctx.get(Connection, {})).membership({}, ctx);
			return [now?.host ?? "", now?.secret ?? ""];
		});
		// Something else has its link.
		const instead = new ScriptedHost(hub.port, new URL(hub.settings.hub).host, host, secret);
		await instead.connect();
		await signOut(other, "/everywhere");
		await aWhile();
		const before = await anns();
		expect(before.length).toBeGreaterThanOrEqual(2);
		// Half a minute later they are back at the hub, before this Pi is.
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 30_000 });
		try {
			await signInAt(hub, new Browser(hub.port), "one", "ann");
			instead.link.close();
			await online(pi);
			await eventually(async () => (await anns()).length === 0);
			const back = await device();
			await aWhile();
			expect(await anns()).toHaveLength(1);
			await signOut(back, "/everywhere");
			await eventually(async () => (await anns()).length === 0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("only for those older than the oldest that still stands there", async () => {
		const first = await device();
		const [old] = await anns();
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10 * 60_000 });
		try {
			await device();
			await aWhile();
			expect(await anns()).toHaveLength(2);
			await signOut(first);
			await eventually(async () => (await anns()).length === 1);
			expect(await anns()).not.toContain(old);
		} finally {
			vi.useRealTimers();
		}
	});
});

it("rule 11: the list of people is the owner's alone: no Admin, no session's agent", async () => {
	const server = pi.server();
	const hold = async (who: PiRoamPrincipal) => {
		const client = await server.client(who, context);
		return client.root(async (own) => (await own.get(GangwayPeople, {})).guests.value, context);
	};
	const admin = await inPi(({ pi }) => person(server, { name: "Ada", in: [pi], role: "admin" }, context));
	await expect(hold(admin)).rejects.toThrow();
	await expect(hold({ kind: "worker", session: "00000000-0000-7000-8000-000000000001" as never })).rejects.toThrow();
	expect((await hold(await piOwner(server, context))).map(({ who }) => who.id)).toEqual([
		emailOf("ann"),
		emailOf("bob"),
	]);
	await inPi(async (_things, ctx) => {
		const { persons } = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
		expect(persons.value).toContain(admin.kind === "person" ? admin.person : "");
	});
});

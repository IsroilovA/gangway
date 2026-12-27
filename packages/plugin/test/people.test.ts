// The people by email in a running Pi, before a real hub: whom it makes, whom it lets in, and what the hub hears of it.

import { DatabaseSync } from "node:sqlite";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type PluginName,
	type Reference,
	until,
} from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow } from "@earendil-works/pi-roam/v1/server/sign-in";
import { person, owner as piOwner, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownerBrowser, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { eventually } from "../../hub/test/support/scripted-host.ts";
import { GUESTS_MAX } from "../../protocol/index.ts";
import { GangwayPeople } from "../people/contract.ts";
import { GUEST, GuestList } from "../people/guest-list.ts";
import { connectPi, online, startPi, type TestPi } from "./support/pi.ts";

let hub: TestHub;
let pi: TestPi;

type Context = Ctx<PiRoamPrincipal>;
type Held = Reference<typeof GuestList>;

const inPi = <T>(act: (list: Held, ctx: Context) => Promise<T>): Promise<T> =>
	pi.server().host.root(async (ctx) => act(await ctx.get(GuestList, {}), ctx), BACKGROUND_CONTEXT);

/** What the hub knows about this Pi's guests, by email. */
function told(): Record<string, string> {
	const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`, { readOnly: true });
	const rows = database.prepare("SELECT email, id FROM guests ORDER BY email").all() as {
		email: string;
		id: string;
	}[];
	database.close();
	return Object.fromEntries(rows.map(({ email, id }) => [email, id]));
}
const hears = (emails: readonly string[]) =>
	eventually(() => JSON.stringify(Object.keys(told())) === JSON.stringify(emails));

/** Gives `who` a role in Pi as a whole, or takes it. */
async function give(who: PersonId, role: "viewer" | undefined, ctx: Context): Promise<void> {
	const things = await thingsStore(pi.server().host, ctx);
	const by = { kind: "plugin", plugin: "test.maker" as PluginName } as const;
	const at = { workspace: things.pi, party: { kind: "person", person: who } } as const;
	if (role === undefined) await things.unsetRole(at, ctx);
	else await things.setRole({ ...at, role, source: by, by }, ctx);
}

const personOf = async (id: string, ctx: Context) =>
	(await ctx.get(SignInFlow, {})).personOf({ provider: GUEST, subject: id }, ctx);

beforeAll(async () => {
	hub = await testHub();
	const owner = await ownerBrowser(hub);
	pi = await startPi();
	await connectPi(pi, hub, owner);
});
afterAll(async () => {
	await pi?.stop();
	await hub?.stop();
});

describe("someone added by email", () => {
	it("is a person of this Pi, and known to the hub for as long as they have a role", async () => {
		await inPi(async (list, ctx) => {
			const { person: bob } = await list.add({ email: " Bob@Example.com " }, ctx);
			const [guest] = list.guests.value;
			expect(guest).toMatchObject({ email: "bob@example.com", enters: false });
			expect(await personOf(guest?.id ?? "", ctx)).toBe(bob);
			expect(told()).toEqual({});

			await give(bob, "viewer", ctx);
			await hears(["bob@example.com"]);
			expect(told()).toEqual({ "bob@example.com": guest?.id });
			expect(list.guests.value[0]?.enters).toBe(true);

			await give(bob, undefined, ctx);
			await hears([]);
			await give(bob, "viewer", ctx);
			await hears(["bob@example.com"]);
		});
	});

	it("stays who they are when added again", async () => {
		await inPi(async (list, ctx) => {
			const before = list.guests.value;
			const { person: bob } = await list.add({ email: "BOB@example.com" }, ctx);
			expect(list.guests.value).toEqual(before);
			expect(await personOf(before[0]?.id ?? "", ctx)).toBe(bob);
		});
	});

	it("stays in while this Pi starts anew: the hub never hears that nobody is", async () => {
		// The hub forgets a user nobody names at once and for good, so one that is still there was named all along.
		const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
		const now = new Date().toISOString();
		database
			.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)')
			.run("bob", "Bob", "bob@example.com", now, now);
		for (let times = 0; times < 3; times++) {
			// As if the last report had been lost, to see that one comes.
			expect(database.prepare("UPDATE guests SET id = '0'").run().changes).toBe(1);
			await pi.restart();
			await online(pi);
			await eventually(() => told()["bob@example.com"] !== "0");
			expect(database.prepare('SELECT count(*) AS count FROM "user" WHERE id = ?').get("bob")).toEqual({ count: 1 });
		}
		database.close();
	});

	it("is told again when the hub couldn't take it, and what changed while it was away", async () => {
		await inPi(async (list, ctx) => {
			const bob = (await personOf(list.guests.value[0]?.id ?? "", ctx)) as PersonId;
			const database = new DatabaseSync(`${hub.settings.dataFolder}/hub.sqlite`);
			database.exec("ALTER TABLE guests RENAME TO away");
			await give(bob, undefined, ctx);
			await eventually(() => hub.logged.some((line) => line.includes("answering PUT")));
			database.exec("ALTER TABLE away RENAME TO guests");
			expect(Object.keys(told())).toEqual(["bob@example.com"]);
			await hears([]);
			database.close();

			await hub.restart(() => give(bob, "viewer", ctx));
			await hears(["bob@example.com"]);
		});
	});

	it("is gone when removed: from Pi with their role, from the hub, and as who they were", async () => {
		await inPi(async (list, ctx) => {
			const id = list.guests.value[0]?.id ?? "";
			const bob = await personOf(id, ctx);
			await list.remove({ id }, ctx);
			expect(list.guests.value).toEqual([]);
			expect(await personOf(id, ctx)).toBeNull();
			await hears([]);
			const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
			await until(roles.persons, (persons) => !persons.includes(bob as PersonId), ctx);

			const { person: again } = await list.add({ email: "bob@example.com" }, ctx);
			expect(again).not.toBe(bob);
			expect(list.guests.value[0]?.id).not.toBe(id);
			await list.remove({ id: list.guests.value[0]?.id ?? "" }, ctx);
		});
	});
});

describe("the list", () => {
	it("keeps everyone when many change it at once", async () => {
		await inPi(async (list, ctx) => {
			const emails = Array.from({ length: 12 }, (_, at) => `guest${at}@example.com`);
			await Promise.all(emails.map((email) => list.add({ email }, ctx)));
			const [first, second, ...rest] = list.guests.value;
			await Promise.all([
				list.remove({ id: first?.id ?? "" }, ctx),
				list.add({ email: "late@example.com" }, ctx),
				list.remove({ id: second?.id ?? "" }, ctx),
			]);
			expect(list.guests.value).toHaveLength(11);
			expect(await personOf(first?.id ?? "", ctx)).toBeNull();
			for (const { id } of rest) expect(await personOf(id, ctx)).not.toBeNull();
			for (const { id } of list.guests.value) await list.remove({ id }, ctx);
		});
	});

	it("takes no more than the hub does, and nothing that is no email", async () => {
		await inPi(async (list, ctx) => {
			for (const email of ["", "bob", "bob@example", "a b@example.com"])
				await expect(list.add({ email }, ctx)).rejects.toThrow("no email");
			for (let at = 0; at < GUESTS_MAX; at++) await list.add({ email: `guest${at}@example.com` }, ctx);
			await expect(list.add({ email: "one@example.com" }, ctx)).rejects.toThrow("too many people");
			expect(list.guests.value).toHaveLength(GUESTS_MAX);
		});
	});

	it("rule 11: is the owner's alone: no Admin, no session's agent", async () => {
		const server = pi.server();
		await server.host.root(async (ctx) => {
			const things = await thingsStore(server.host, ctx);
			const hold = async (who: PiRoamPrincipal) => {
				const client = await server.client(who, BACKGROUND_CONTEXT);
				return client.root(async (own) => (await own.get(GangwayPeople, {})).hub.value, BACKGROUND_CONTEXT);
			};
			const admin = await person(server, { name: "Ann", in: [things.pi], role: "admin" }, BACKGROUND_CONTEXT);
			await expect(hold(admin)).rejects.toThrow();
			await expect(
				hold({ kind: "worker", session: "00000000-0000-7000-8000-000000000001" as never }),
			).rejects.toThrow();
			expect(await hold(await piOwner(server, BACKGROUND_CONTEXT))).toBe(hub.settings.hub);
		}, BACKGROUND_CONTEXT);
	});
});

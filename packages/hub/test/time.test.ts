// What ends by time alone, on a clock of the test's own: the timers and dates of the hub are its, the network is real.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pagesPath } from "@gangway/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { aloneAt } from "../src/features/door/contract.ts";
import { makeOwnerLink } from "../src/features/sign-in/owner-link.ts";
import { Browser } from "./support/browser.ts";
import { connectHost, ownerBrowser, type TestHub, testHub, visit } from "./support/hub.ts";
import { closed, eventually, opened, type ScriptedHost } from "./support/scripted-host.ts";

const DAY = 24 * 3600_000;
/** What the first requests of a host may have on their way. */
const WINDOW = 1024 * 1024;

let hub: TestHub;
let owner: Browser;
let host: ScriptedHost;

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
	hub = await testHub();
	owner = await ownerBrowser(hub);
	host = await connectHost(hub, owner, "Mac");
	await host.connect();
	await visit(hub, owner, host, "mac");
});
afterEach(async () => {
	const stopping = hub.stop();
	vi.advanceTimersByTime(5_000);
	await stopping;
	vi.useRealTimers();
});

const INVITE = "/_pi-roam/invite/";
/** As the browser of someone who chose to join without an email. */
async function joining(): Promise<Browser> {
	const browser = new Browser(hub.port);
	const { url } = await browser.load(`${at(INVITE)}some.secret`);
	const loaded = browser.load(hub.settings.hub + aloneAt(new URL(url).search));
	const { connection_id: channel } = await host.opened(INVITE);
	host.answer(channel);
	host.end(channel);
	await loaded;
	host.heard.length = 0;
	return browser;
}

const at = (path: string) => `${hub.at("mac")}${path}`;
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const status = async (path: string) => {
	const asked = owner.ask(at(path));
	const answered = host.opened(path).then(
		({ connection_id: channel }) => {
			host.answer(channel);
			host.end(channel);
		},
		() => {},
	);
	const { status } = await asked;
	if (status === 200) await answered;
	return status;
};

/** Lets `ms` pass, with a sign of life from the host now and then: only what is tested may end the wait. */
async function pass(ms: number): Promise<void> {
	const step = 25_000;
	for (let left = ms; left > 0; left -= step) {
		const pongs = () => host.heard.filter(({ type }) => type === "pong").length;
		const before = pongs();
		host.link.send('{"version":2,"type":"ping"}');
		await eventually(() => pongs() > before);
		vi.advanceTimersByTime(Math.min(left, step));
	}
}

describe("a sign-in", () => {
	it("ends 30 days after a browser last used it: the hub's own housekeeping is no use", async () => {
		later(29 * DAY);
		hub.tidy();
		later(2 * DAY);
		expect((await owner.ask(at("/x"))).status).toBe(401);
		expect((await owner.ask(`${hub.settings.hub}/api/me`)).status).toBe(401);
	});

	it("lasts for someone who is only ever at their Pi, and so does the hub's cookie", async () => {
		for (const path of ["/1", "/2"]) {
			later(29 * DAY);
			expect(await status(path)).toBe(200);
		}
		const { headers } = await owner.ask(`${hub.settings.hub}/api/me`);
		expect(headers["set-cookie"]?.join()).toMatch(/^__Host-hub\.session_token=.+Max-Age=34560000/);
	});

	it("closes what is open when it ends, and its visits with it", async () => {
		const socket = owner.socket(at("/socket"));
		await host.pair((await host.opened("/socket")).connection_id);
		await opened(socket);
		const code = closed(socket);
		later(31 * DAY);
		hub.tidy();
		expect(await code).toBe(1008);
		expect((await owner.ask(at("/x"))).status).toBe(401);
	});

	it("leaves nothing behind once it is over, nor one that was begun and left", async () => {
		await makeOwnerLink(hub.settings);
		const database = new DatabaseSync(join(hub.settings.dataFolder, "hub.sqlite"));
		const rows = () =>
			["session", "verification"].map((table) => database.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
		hub.tidy();
		expect(rows()).toEqual([1, 1]);
		later(601_000);
		hub.tidy();
		expect(rows()).toEqual([1, 0]);
		later(31 * DAY);
		hub.tidy();
		expect(rows()).toEqual([0, 0]);
		database.close();
	});

	it("of someone no Pi lets in is gone after an hour, with their account, and nobody else's", async () => {
		const database = new DatabaseSync(join(hub.settings.dataFolder, "hub.sqlite"));
		const add = (name: string) => {
			const now = new Date().toISOString();
			database
				.prepare(
					'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)',
				)
				.run(name, name, `${name}@example.com`, now, now);
			database
				.prepare(
					"INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
				)
				.run(name, name, name, new Date(Date.now() + DAY).toISOString(), now, now);
		};
		const left = () =>
			database.prepare('SELECT email FROM session JOIN "user" ON "user".id = userId ORDER BY email').all();
		for (const name of ["bob", "eve"]) add(name);
		await host.report(["bob@example.com"]);
		later(3_599_000);
		hub.tidy();
		expect(left()).toHaveLength(3);
		later(2_000);
		hub.tidy();
		expect(left().map(({ email }) => email)).toEqual(["bob@example.com", "owner@example.com"]);
		database.close();
	});

	it("by the owner's link has ten minutes to begin", async () => {
		const link = await makeOwnerLink(hub.settings);
		later(601_000);
		const late = await new Browser(hub.port).load(link);
		expect(new URL(late.url).searchParams.get("error")).toMatch(/_TOKEN$/);
	});
});

describe("rule 9: nobody is waited for without end", () => {
	it("a Pi that never answers", async () => {
		const asked = owner.ask(at("/silent"));
		await host.opened("/silent");
		await eventually(() => host.heard.some(({ type }) => type === "end"));
		await pass(120_000);
		expect((await asked).status).toBe(504);
	});

	/** Two megabytes on their way to the Pi, which took only its window. */
	async function upload(path: string) {
		const sent = owner.start(at(path), { method: "POST" });
		const answer = new Promise<number>((resolve) => {
			sent.on("response", (response) => resolve(response.statusCode ?? 0));
		});
		sent.end(new Uint8Array(2 * WINDOW));
		const { connection_id: channel } = await host.opened(path);
		await eventually(() => host.received(channel) === WINDOW);
		return { answer, channel };
	}

	it("someone who only joins, whatever they do with a request, for more than half a minute", async () => {
		const browser = await joining();
		const post = { method: "POST", headers: { "content-type": "application/json", "content-length": "100" } };
		const unfinished = browser.start(at(INVITE), post);
		unfinished.write("{");
		const cutOff = new Promise((resolve) => unfinished.on("close", resolve));
		const first = (await host.opened(INVITE)).connection_id;
		const [answer, second] = await Promise.all([
			browser.open(at(`${INVITE}file`)),
			host.opened(`${INVITE}file`).then(({ connection_id: channel }) => {
				host.answer(channel);
				host.send(channel, new Uint8Array(1000));
				return channel;
			}),
		]);
		answer.on("error", () => {});
		await pass(29_000);
		expect([first, second].map((channel) => host.wasClosed(channel))).toEqual([false, false]);
		await pass(1_000);
		await cutOff;
		await eventually(() => host.wasClosed(first) && host.wasClosed(second));
	});

	it("someone who calls a webhook neither, whoever holds it up", async () => {
		const [ring, other] = ["/x/acme.doorbell/ring", "/x/acme.doorbell/other"];
		const sender = new Browser(hub.port);
		const sent = sender.start(at(ring), { method: "POST", headers: { origin: "null", "content-length": "100" } });
		sent.write("{");
		const cutOff = new Promise((resolve) => sent.on("close", resolve));
		const first = (await host.opened(ring)).connection_id;
		// This one the Pi never answers.
		const silent = sender.ask(at(other), { headers: { "sec-fetch-site": "cross-site" } }).catch(() => "cut off");
		const second = (await host.opened(other)).connection_id;
		await pass(29_000);
		expect([first, second].map((channel) => host.wasClosed(channel))).toEqual([false, false]);
		await pass(1_000);
		await cutOff;
		expect(await silent).toBe("cut off");
		await eventually(() => host.wasClosed(first) && host.wasClosed(second));
	});

	it.each([
		["who only joins", INVITE],
		["who calls a webhook", "/x/acme.doorbell/ring"],
	])("someone %s, also once they were answered and go on sending", async (_who, path) => {
		const browser = path === INVITE ? await joining() : new Browser(hub.port);
		const headers = { "content-length": "1000000000", ...(path !== INVITE && { origin: "null" }) };
		const sent = browser.start(at(path), { method: "POST", headers });
		sent.write("{");
		const hungUp = new Promise((resolve) => sent.on("socket", (socket) => socket.on("close", () => resolve(true))));
		let over = false;
		void hungUp.then(() => {
			over = true;
		});
		const answered = new Promise((resolve) =>
			sent.on("response", (response) => response.resume().on("end", resolve)),
		);
		const { connection_id: channel } = await host.opened(path);
		host.answer(channel, 200, [["content-length", "0"]]);
		host.end(channel);
		await answered;
		await pass(29_000);
		sent.write("{");
		expect(over).toBe(false);
		await pass(1_000);
		await hungUp;
	});

	it("a Pi that takes nothing more of an upload", async () => {
		const { answer } = await upload("/stuck");
		await pass(120_000);
		expect(await answer).toBe(504);
	});

	it("but a Pi that takes it slowly has all the time", async () => {
		const { answer, channel } = await upload("/slowly");
		for (let count = 1; count <= 3; count++) {
			await pass(110_000);
			host.say(channel, { type: "credit", bytes: 1024 });
			await eventually(() => host.received(channel) === WINDOW + count * 1024);
		}
		expect(host.wasClosed(channel)).toBe(false);
		await pass(120_000);
		expect(await answer).toBe(504);
	});

	it("but a browser that sends slowly has all the time", async () => {
		const upload = owner.start(at("/slow"), { method: "POST" });
		upload.write("a");
		const { connection_id: channel } = await host.opened("/slow");
		await eventually(() => host.received(channel) === 1);
		await pass(600_000);
		expect(host.wasClosed(channel)).toBe(false);
		upload.destroy();
	});

	it("a small body that doesn't come", async () => {
		const asking = new Browser(hub.port).start(`${hub.settings.hub}/v1/pairings`, { method: "POST" });
		const answer = new Promise<number>((resolve) => {
			asking.on("response", (response) => resolve(response.statusCode ?? 0));
		});
		asking.write("{");
		const seen = answer.then(() => true);
		await eventually(async () => {
			vi.advanceTimersByTime(1_000);
			return Promise.race([seen, Promise.resolve(false)]);
		});
		expect(await answer).toBe(408);
	});

	it("a page that a host stops sending", async () => {
		const sent = new Browser(hub.port).start(`${hub.settings.hub}${pagesPath(host.id)}`, {
			method: "POST",
			headers: { authorization: `Bearer ${host.secret}` },
		});
		const ended = new Promise((resolve) => sent.on("close", () => resolve("ended")));
		const bundles = () => readdirSync(join(hub.settings.dataFolder, "pages")).length;
		sent.write("{");
		await eventually(() => bundles() === 1);
		await pass(25_000);
		sent.write("{");
		// The hub took it, and its patience starts anew.
		await new Promise((resolve) => setImmediate(resolve));
		await pass(20_000);
		expect(bundles()).toBe(1);
		await pass(30_000);
		expect(await ended).toBe("ended");
		await eventually(() => bundles() === 0);
	});

	it("a link that fell silent, by the hub alone", async () => {
		const gone = closed(host.link);
		for (let count = 0; count < 13; count++) vi.advanceTimersByTime(5_000);
		await gone;
		expect(JSON.parse((await owner.ask(`${hub.settings.hub}/api/pis`)).body)).toMatchObject([{ online: false }]);
	});

	it("a browser that doesn't answer when the hub stops", async () => {
		const socket = owner.socket(at("/asleep"));
		await host.pair((await host.opened("/asleep")).connection_id);
		await opened(socket);
		socket.pause();
		// `afterEach` stops the hub, five seconds later by its clock, or this file never ends.
		expect(socket.readyState).toBe(WebSocket.OPEN);
	});
});

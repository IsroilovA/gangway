// What reaches a Pi from senders that can't sign in, and what they can't do with it: at the hub, before a scripted Pi.

import { request } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS_HEADER, Browser } from "./support/browser.ts";
import {
	addComputer,
	connectHost,
	onceGivenUp,
	openBoth,
	ownerBrowser,
	post,
	type TestHub,
	testHub,
	visit,
} from "./support/hub.ts";
import { eventually, opened, type ScriptedHost } from "./support/scripted-host.ts";
import { publish } from "./support/upload.ts";

const RING = "/x/acme.doorbell/ring";
const NOBODY = { kind: "nobody" };
const OWN = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

let hub: TestHub;
let owner: Browser;
let mac: ScriptedHost;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	await mac.connect();
	await visit(hub, owner, mac, "mac");
});
afterAll(() => hub.stop());
beforeEach(() => {
	mac.heard.length = 0;
});

const at = (path: string, label = "mac") => hub.at(label) + path;
const isAway = async () => !(await owner.ask(`${hub.settings.hub}/api/pis`)).body.includes('"online":true');
const asked = () => mac.heard.filter(({ type }) => type === "connection_open");

/** Sends as a program does: with no word of a browser's, and with `path` as it is written, which `new URL` would change. */
function send(path: string, { headers = {}, method = "POST", label = "mac" } = {}): Promise<number> {
	const { host } = new URL(hub.at(label));
	const { promise, resolve, reject } = Promise.withResolvers<number>();
	const sent = request({
		host: "127.0.0.1",
		port: hub.port,
		path,
		method,
		headers: { host, ...headers },
		agent: false,
	});
	sent.on("response", (response) => {
		response.resume();
		resolve(response.statusCode ?? 0);
	});
	sent.on("error", reject);
	sent.end(method === "POST" ? "ding" : undefined);
	return promise;
}

/** What the Pi hears while `act` goes on, answered. */
async function answered(act: Promise<unknown>, path = RING) {
	const open = await mac.opened(path);
	mac.answer(open.connection_id);
	mac.end(open.connection_id);
	await act;
	mac.heard.length = 0;
	return open;
}

describe("rule 10: a request that nobody's visit lets in", () => {
	it("is carried to what a plugin answers, as nobody's", async () => {
		for (const method of ["POST", "GET", "PUT", "OPTIONS"])
			expect((await answered(send(RING, { method }))).principal).toEqual(NOBODY);
	});

	it("comes with what a signature needs, and with nothing about who it is from", async () => {
		const signed = { Authorization: "Bearer s3cret", "X-Hub-Signature-256": "sha256=ab", "Content-Type": "a/b" };
		const claims = {
			Cookie: "a=b",
			"X-Gangway-Principal": "owner",
			"X-Forwarded-For": "192.0.2.1",
			Forwarded: "for=x",
		};
		const sending = send(`${RING}?a=%2F&b=c`, { headers: { ...signed, ...claims } });
		const open = await answered(sending, `${RING}?a=%2F&b=c`);
		const names = open.request.headers.map(([name]) => name);
		for (const header of Object.entries(signed)) expect(open.request.headers).toContainEqual(header);
		for (const name of Object.keys(claims)) expect(names).not.toContain(name);
	});

	it("reaches nothing else, however its path is written", async () => {
		for (const path of [
			"/",
			"/x",
			"/_pi-roam/ws",
			"/_pi-roam/sign-in/gangway/",
			"/_pi-roam/invite/id.secret",
			"/x/../_pi-roam/sign-in/gangway/",
			"/x/%2e%2e/_pi-roam/ws",
			"/x/..\\_pi-roam\\ws",
			"/%78/acme.doorbell/ring",
			"//x/acme.doorbell/ring",
			"/__pis",
		])
			for (const method of ["GET", "POST"]) expect([401, 403], path).toContain(await send(path, { method }));
		expect(asked()).toEqual([]);
	});

	it("reaches no computer, dev server, published page, nor a Pi that isn't there", async () => {
		const computer = await addComputer(hub, owner, "Attic");
		await publish(hub, mac, { name: "report" });
		mac.heard.length = 0;
		for (const label of ["attic", "fwd--mac--shop", "report", "nowhere"])
			for (const method of ["GET", "POST"])
				expect([401, 403, 404], label).toContain(await send(RING, { method, label }));
		expect([...asked(), ...computer.asMachine]).toEqual([]);
	});

	it("opens no WebSocket", async () => {
		await expect(opened(new Browser(hub.port).socket(at(RING)))).rejects.toThrow("401");
		await expect(opened(new Browser(hub.port).socket(at(RING), [], hub.at("vps")))).rejects.toThrow("403");
		expect(asked()).toEqual([]);
	});

	it("hears nothing of a Pi that is away but that it is offline, and is not kept for it", async () => {
		mac.link.terminate();
		await eventually(isAway);
		const early = send(RING);
		await new Promise((resolve) => setTimeout(resolve, 100));
		await mac.connect();
		await answered(early);
		expect(await early).toBe(200);
		mac.link.terminate();
		await eventually(isAway);
		expect(await onceGivenUp(() => send(RING))).toBe(503);
		await mac.connect();
		expect(asked()).toEqual([]);
	});
});

describe("rule 4: a page of another site", () => {
	it("is nobody at a webhook too, with the owner's visit along, and sends no cookie on", async () => {
		for (const site of ["same-site", "cross-site"]) {
			const headers = { "sec-fetch-site": site, "sec-fetch-mode": "no-cors" };
			for (const asking of [
				{ headers },
				{ ...post({}), headers: { ...headers, origin: "https://elsewhere.example" } },
			]) {
				const open = await answered(owner.ask(at(RING), asking));
				expect(open.principal).toEqual(NOBODY);
				expect(JSON.stringify(open.request)).not.toContain("__Host-");
			}
		}
	});
});

describe("what stays as it was at a plugin's routes", () => {
	it("someone with a visit is there as themself", async () => {
		for (const asking of [{}, { headers: OWN }, post({})])
			expect((await answered(owner.ask(at(RING), asking))).principal).toEqual({ kind: "owner" });
	});

	it("a Pi's own page whose visit is over hears so, and signs in again", async () => {
		const page = new Browser(hub.port);
		for (const asking of [{ headers: OWN }, post({})]) expect((await page.ask(at(RING), asking)).status).toBe(401);
		expect(asked()).toEqual([]);
	});

	it("a page load goes through the door, and shows in no other site's frame", async () => {
		const page = await new Browser(hub.port).load(at("/x/pi.auth/callback?code=c"), {
			"sec-fetch-site": "cross-site",
		});
		expect(page.url).toContain(`${hub.settings.hub}/sign-in`);
		const framed = { "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe" };
		expect((await new Browser(hub.port).load(at(RING), framed)).status).toBe(403);
		expect(asked()).toEqual([]);
	});
});

describe("rule 9: a flood of webhooks", () => {
	it("is cut off for its address after 300 in a minute, and for no other", async () => {
		const away = { headers: { origin: "null" } };
		const device = new Browser(hub.port);
		mac.link.terminate();
		await eventually(isAway);
		await onceGivenUp(async () => {
			const seen: number[] = [];
			for (let count = 0; count < 301; count++) seen.push((await device.ask(at(RING), away)).status);
			expect([seen.indexOf(429), seen.at(-2)]).toEqual([300, 503]);
			expect((await new Browser(hub.port).ask(at(RING), away)).status).toBe(503);
		});
		await mac.connect();
	});

	it("has 32 open at once from one address, each until it ends, whichever way", async () => {
		const from = (address: string) => {
			const sent = new Browser(hub.port, address).start(at(RING), { method: "POST", headers: { origin: "null" } });
			const status = new Promise<number>((resolve) => {
				sent.on("response", (response) => {
					response.resume();
					resolve(response.statusCode ?? 0);
				});
			});
			sent.end("ding");
			return { sent, status };
		};
		const channels = () =>
			mac.heard.flatMap((heard) => (heard.type === "connection_open" ? [heard.connection_id] : []));
		const all = Array.from({ length: 32 }, () => from("192.0.2.1"));
		await eventually(() => channels().length === 32);
		expect(await from("192.0.2.1").status).toBe(429);
		// Another address has its own.
		const other = from("192.0.2.2");
		await eventually(() => channels().length === 33);
		// One is answered, one's sender leaves, and one the Pi breaks off.
		const [answeredOne = "", left = "", broken = ""] = channels();
		mac.answer(answeredOne, 204);
		mac.end(answeredOne);
		mac.say(broken, { type: "connection_close", code: 1011 });
		// Which of them is whose, only the answers say.
		const statuses = await Promise.all([
			Promise.race(
				all.map(({ status }) => status.then((status) => (status === 204 ? status : new Promise(() => {})))),
			),
			Promise.race(
				all.map(({ status }) => status.then((status) => (status === 502 ? status : new Promise(() => {})))),
			),
		]);
		expect(statuses).toEqual([204, 502]);
		expect(left).not.toBe("");
		for (const { sent } of all) sent.destroy();
		await eventually(() => mac.wasClosed(left));
		const again = Array.from({ length: 32 }, () => from("192.0.2.1"));
		await eventually(() => channels().length === 33 + 32);
		expect(await from("192.0.2.1").status).toBe(429);
		for (const { sent } of [...again, other]) sent.destroy();
		await eventually(() =>
			channels().every((channel) => channel === answeredOne || channel === broken || mac.wasClosed(channel)),
		);
	});

	it("counts a call until all of it came, also once it was answered", async () => {
		const start = () => {
			const headers = { origin: "null", "content-length": "2" };
			const sent = new Browser(hub.port, "192.0.2.3").start(at(RING), { method: "POST", headers });
			sent.write("d");
			return {
				sent,
				status: new Promise<number>((resolve) =>
					sent.on("response", (response) => {
						response.resume().on("end", () => resolve(response.statusCode ?? 0));
					}),
				),
			};
		};
		const answers = async (count: number) => {
			const open = () =>
				mac.heard.flatMap((heard) => (heard.type === "connection_open" ? [heard.connection_id] : []));
			await eventually(() => open().length === count);
			for (const channel of open()) {
				mac.answer(channel, 401, [["content-length", "0"]]);
				mac.end(channel);
			}
			mac.heard.length = 0;
		};
		const all = Array.from({ length: 32 }, start);
		await answers(32);
		for (const { status } of all) expect(await status).toBe(401);
		expect(await start().status).toBe(429);
		// One sends the rest, and one leaves.
		all[0]?.sent.end("d");
		all[1]?.sent.destroy();
		await new Promise((resolve) => setTimeout(resolve, 50));
		const more = [start(), start()];
		await answers(2);
		for (const { status } of more) expect(await status).toBe(401);
		expect(await start().status).toBe(429);
		for (const { sent } of [...all, ...more]) sent.destroy();
	});

	it("takes only its own share: what others have open goes on, and what they ask", async () => {
		const here = await openBoth(hub, owner, mac, "mac");
		const flood = Array.from({ length: 200 }, (_, count) =>
			send(RING, { headers: { [ADDRESS_HEADER]: `192.0.2.${count % 10}` } }).catch(() => 0),
		);
		expect(await Promise.race(flood)).toBe(503);
		await eventually(() => asked().length === 128);
		mac.heard.length = 0;
		await answered(owner.ask(at("/w/pi")), "/w/pi");
		let over = false;
		void Promise.race([here.cut, here.socket]).then(() => {
			over = true;
		});
		await new Promise((resolve) => setImmediate(resolve));
		expect(over).toBe(false);
		mac.link.terminate();
		await Promise.all(flood);
		await mac.connect();
	});
});

// Rule 9: how much one host, one person or one stranger can take of the hub. And what the front door does for routes
// that no feature has yet.

import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { createFrontDoor } from "../src/core/front-door.ts";
import { asPi, type HttpEvents, Link } from "../src/features/relay/link.ts";
import { Relay } from "../src/features/relay/relay.ts";
import { ADDRESS_HEADER, type Browser } from "./support/browser.ts";
import { connectHost, ownerBrowser, type TestHub, testHub, visit } from "./support/hub.ts";
import { closed, eventually, opened, ScriptedHost } from "./support/scripted-host.ts";

let hub: TestHub;
let owner: Browser;
let host: ScriptedHost;

beforeAll(async () => {
	hub = await testHub();
	owner = await ownerBrowser(hub);
	host = await connectHost(hub, owner, "Mac");
	await host.connect();
	await visit(hub, owner, host, "mac");
});
afterAll(() => hub.stop());

const at = (path: string) => `${hub.at("mac")}${path}`;

/** A link to a host that says nothing. `reads`: whether it takes what is sent. `unread`: how much it left already. */
function quietLink({ reads = true, unread = 0 } = {}) {
	let cutOff = false;
	const socket = Object.assign(new EventEmitter(), {
		readyState: 1,
		bufferedAmount: unread,
		send: (message: string | Uint8Array) => {
			if (!reads) socket.bufferedAmount += message.length;
		},
		close: () => {},
		terminate: () => {
			cutOff = true;
		},
	});
	const link = new Link(socket as unknown as WebSocket, asPi, { broken: () => {}, gone: () => {} });
	const closedWith: (number | undefined)[] = [];
	const events: HttpEvents = {
		response: () => {},
		data: () => {},
		end: () => {},
		credit: () => {},
		closed: (code) => closedWith.push(code),
	};
	const opening = {
		public_origin: "https://mac.example.com",
		request: { method: "GET", path: "/", headers: [] },
	} as const;
	const open = (who: string, stands = () => true) => {
		const guest = { kind: "guest", who: { by: "email", id: `${who}@example.com` } } as const;
		const principal =
			who === "owner" || who === "nobody"
				? ({ kind: who } as const)
				: who === "joining"
					? ({ ...guest, kind: who } as const)
					: guest;
		return link.openHttp({ ...opening, principal }, { who, stands }, events);
	};
	return {
		link,
		closedWith,
		open,
		/** The host asks whether the hub is there, `times` times. */
		pings: (times: number) => {
			for (let count = 0; count < times; count++)
				socket.emit("message", Buffer.from('{"version":2,"type":"ping"}'), false);
			return cutOff;
		},
		end: () => socket.emit("close"),
	};
}

describe("channels", () => {
	it("one person can't take all of a host's, and all guests together can't lock its owner out", () => {
		const { open, end } = quietLink();
		const taken = (who: string, count: number) =>
			Array.from({ length: count }, () => open(who)).filter(Boolean).length;
		expect(taken("anna", 200)).toBe(128);
		expect(taken("bob", 1)).toBe(1);
		expect(taken("bob", 200) + taken("carol", 200) + taken("dave", 200)).toBe(383);
		expect(taken("erin", 1)).toBe(0);
		expect(taken("owner", 200)).toBe(128);
		end();
	});

	it("rule 9: all who call a webhook have no more than one person, and strangers little of each on its way", () => {
		const { open, end } = quietLink();
		const windows = Array.from({ length: 200 }, () => open("nobody")?.window).filter(Boolean);
		expect(windows).toEqual(Array(128).fill(16 * 1024));
		expect(open("joining")?.window).toBe(16 * 1024);
		// None of the sixteen large ones is gone.
		const others = ["owner", "anna"].flatMap((who) => Array.from({ length: 10 }, () => open(who)?.window));
		expect(others).toEqual([...Array(16).fill(1024 * 1024), ...Array(4).fill(256 * 1024)]);
		end();
	});

	it("rule 9: that wait for a host on its way back are so many, and never all strangers'", async () => {
		const relay = new Relay({ log: { info: () => {}, failed: () => {} }, onTurned: () => {} });
		const opening = { principal: { kind: "nobody" }, request: { method: "GET", path: "/", headers: [] } } as const;
		const exchange = { request: { method: "GET", headers: {} }, response: {} } as never;
		/** How many of `count` requests are told at once that the host is offline. */
		const refused = async (who: string, count: number) => {
			let told = 0;
			for (let each = 0; each < count; each++)
				void relay.carry("host", { opening, holder: { who, stands: () => true } }, exchange, () => told++);
			await new Promise((resolve) => setImmediate(resolve));
			return told;
		};
		expect(await refused("nobody", 1000)).toBe(872);
		expect(await refused("joining", 1000)).toBe(872);
		expect([await refused("owner", 100), await refused("anna", 100)]).toEqual([0, 0]);
		expect(await refused("bob", 100)).toBe(44);
	});

	it("rule 9: of the owner's are one person's, at a Pi and at its dev servers", async () => {
		const shop = `${hub.at("fwd--mac--shop")}/`;
		const loading = owner.load(shop);
		const { connection_id: page } = await host.opened("/");
		host.answer(page);
		host.end(page);
		await loading;
		let refused = 0;
		const asking = [at("/pi"), `${shop}program`].flatMap((url) =>
			Array.from({ length: 100 }, () => {
				const sent = owner.start(url);
				sent.on("response", ({ statusCode }) => {
					if (statusCode === 503) refused++;
				});
				sent.end();
				return sent;
			}),
		);
		await eventually(() => refused === 72);
		for (const sent of asking) sent.destroy();
	});

	it("rule 10: end for a holder the hub can't ask about", () => {
		const { link, open, closedWith, end } = quietLink();
		open("anna");
		open("bob", () => {
			throw new Error("the database is locked");
		});
		link.recheck();
		expect(closedWith).toEqual([1008]);
		end();
	});
});

describe("a host that", () => {
	it("asks without end and never reads loses its link", () => {
		const deaf = quietLink({ reads: false, unread: 52 * 1024 * 1024 - 100_000 });
		expect(deaf.pings(1_000)).toBe(false);
		expect(deaf.pings(10_000)).toBe(true);
		deaf.end();
		// Uploads that were started and dropped: their windows are free again, their bytes are still here.
		const full = quietLink({ reads: false });
		let started = 0;
		for (; started < 1_000 && !full.pings(1); started++) {
			const upload = full.open("anna");
			upload?.send(new Uint8Array(256 * 1024));
			upload?.close(1011);
		}
		expect(started).toBe(208);
		full.end();
		const good = quietLink();
		expect(good.pings(50_000)).toBe(false);
		good.end();
	});

	it("isn't kept out by strangers without its secret", async () => {
		// From the same address as the host, and for the same place.
		const stranger = new ScriptedHost(hub.port, new URL(hub.settings.hub).host, host.id, "x".repeat(43));
		for (let count = 0; count < 61; count++) await expect(stranger.connect()).rejects.toThrow("401");
		await host.connect();
	});

	it("connects without end has to wait", async () => {
		const other = await testHub();
		const pi = await connectHost(other, await ownerBrowser(other), "Pi");
		for (let count = 0; count < 60; count++) await pi.connect();
		await expect(pi.connect()).rejects.toThrow("429");
		await other.stop();
	});
});

describe("a stranger", () => {
	it("who asks for much and reads nothing costs the hub no memory", async () => {
		const held = () => process.memoryUsage().arrayBuffers;
		const before = held();
		const program = readFileSync(join(dirname(hub.settings.dataFolder), "pages", "pi-env", "linux-x64")).byteLength;
		const { host } = new URL(hub.settings.hub);
		const sockets = Array.from({ length: 30 }, (_, count) => {
			const socket = connect(hub.port, "127.0.0.1");
			socket.on("error", () => {});
			socket.write(`GET /pi-env/linux-x64 HTTP/1.1\r\nHost: ${host}\r\n${ADDRESS_HEADER}: 10.0.0.${count}\r\n\r\n`);
			return socket;
		});
		// Each has the start of its answer, and leaves the rest.
		await Promise.all(
			sockets.map((socket) => new Promise((resolve) => socket.once("readable", () => resolve(true)))),
		);
		expect(held() - before).toBeLessThan(program * 5);
		for (const socket of sockets) socket.destroy();
	});
});

describe("WebSockets", () => {
	it("of one host hold no more than its share, and the others go on", async () => {
		const path = (count: number) => `/big-${count}`;
		const sockets = await Promise.all(
			Array.from({ length: 7 }, async (_, count) => {
				const socket = owner.socket(at(path(count)));
				await host.pair((await host.opened(path(count))).connection_id);
				await opened(socket);
				return { socket, code: closed(socket) };
			}),
		);
		// Each the start of a message whose end never comes.
		for (const { socket } of sockets) socket.send(new Uint8Array(24 * 1024 * 1024), { fin: false });
		expect(await Promise.race(sockets.map(({ code }) => code))).toBe(1011);
		await eventually(() => sockets.filter(({ socket }) => socket.readyState !== 1).length >= 1);
		expect(sockets.filter(({ socket }) => socket.readyState === 1).length).toBeGreaterThanOrEqual(4);
		for (const { socket } of sockets) socket.terminate();
	});

	it("that are refused are hung up on, whatever the other side does", async () => {
		const socket = connect({ port: hub.port, host: "127.0.0.1", allowHalfOpen: true });
		const gone = new Promise((resolve) => socket.on("close", resolve));
		let answer = "";
		socket.on("data", (chunk) => {
			answer += chunk;
		});
		socket.on("error", () => {});
		const name = new URL(hub.at("mac")).host;
		socket.write(`GET / HTTP/1.1\r\nHost: ${name}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
		await eventually(() => answer.startsWith("HTTP/1.1 403"));
		// A side that hung up answers what still comes with a reset.
		const knocking = setInterval(() => socket.write("x"), 10);
		await gone;
		clearInterval(knocking);
	});
});

describe("rule 4: a WebSocket for people", () => {
	let server: Server;
	let url = "";

	beforeAll(async () => {
		const settings = { ...hub.settings, hub: "http://hub.localhost" };
		server = createFrontDoor({
			settings,
			features: [],
			siteAt: () => ({
				has: () => true,
				guarded: () => undefined,
				request: () => {},
				upgrade: (_label, { refuse }) => refuse(418),
			}),
			identify: { person: async () => undefined, isOver: async () => false, host: () => undefined },
			log: { info: () => {}, failed: () => {} },
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/live`;
	});
	afterAll(() => server.close());

	// No feature has to remember it: this one doesn't.
	it("opens for an address's own page alone", async () => {
		const { WebSocket } = await import("ws");
		const host = "new.localhost";
		const from = (origin?: string) =>
			opened(new WebSocket(url, { headers: { host, ...(origin === undefined ? {} : { origin }) } }));
		await expect(from(`http://${host}`)).rejects.toThrow("418");
		for (const origin of ["https://evil.example", "http://mac.localhost", undefined])
			await expect(from(origin)).rejects.toThrow("403");
	});
});

it("a hub that can't listen says so and ends", async () => {
	const folder = mkdtempSync(join(tmpdir(), "gangway-test-"));
	const pages = join(dirname(hub.settings.dataFolder), "pages");
	const from = (path: string) => JSON.stringify(new URL(`../src/${path}`, import.meta.url).href);
	// As `main.ts` starts it, but with pages that are always there.
	const program = `
		import { readSettings } from ${from("core/settings.ts")};
		import { startHub } from ${from("hub.ts")};
		startHub(readSettings(process.env), console, ${JSON.stringify(pages)}).catch((error) => {
			console.error(error.message);
			process.exitCode = 1;
		});`;
	const child = spawn(process.execPath, ["--input-type=module", "--eval", program], {
		env: {
			PATH: process.env.PATH,
			HUB_URL: "http://hub.localhost",
			LISTEN: `127.0.0.1:${hub.port}`,
			DATA_FOLDER: folder,
			HUB_SECRET: "s".repeat(32),
			PI_DOMAIN: "localhost",
			OWNER_EMAIL: "owner@example.com",
		},
		stdio: ["ignore", "ignore", "pipe"],
		// One that doesn't end by itself, which this test is about, is ended.
		timeout: 10_000,
	});
	let said = "";
	child.stderr.on("data", (chunk) => {
		said += chunk;
	});
	const code = await new Promise((resolve) => child.on("exit", resolve));
	rmSync(folder, { recursive: true, force: true });
	expect(code).toBe(1);
	expect(said).toContain("EADDRINUSE");
});

// Rule 9 at the relay: a host that misbehaves, a browser that does, and what each costs the other.

import { WINDOW_BYTES } from "@gangway/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { Browser } from "./support/browser.ts";
import { connectHost, onceGivenUp, ownerBrowser, post, type TestHub, testHub, visit } from "./support/hub.ts";
import { closed, eventually, opened, type ScriptedHost } from "./support/scripted-host.ts";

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

beforeEach(async () => {
	if (host.link.readyState !== WebSocket.OPEN) await host.connect();
});

const at = (path: string) => `${hub.at("mac")}${path}`;
const isOnline = async () =>
	JSON.parse((await owner.ask(`${hub.settings.hub}/api/pis`)).body).some(
		(pi: { id: string; online: boolean }) => pi.id === host.id && pi.online,
	);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks for `path`, and answers the channel it comes to the host on. */
async function asked(path: string) {
	const answer = owner.ask(at(path)).catch((error: Error) => error);
	return { answer, channel: (await host.opened(path)).connection_id };
}

/** That the host is as useful as before. */
async function stillWorks(): Promise<void> {
	const path = `/still-${Math.random()}`;
	const { answer, channel } = await asked(path);
	host.answer(channel, 200, [["content-length", "2"]]);
	host.send(channel, Buffer.from("ok"));
	host.end(channel);
	expect(await answer).toMatchObject({ status: 200, body: "ok" });
}

describe("a host that", () => {
	it("sends more than it may costs that request alone", async () => {
		const reading = owner.open(at("/too-fast"));
		const { connection_id: channel } = await host.opened("/too-fast");
		const other = await asked("/meanwhile");
		host.answer(channel);
		// Nobody reads, so nothing gives the host room for more.
		const answer = await reading;
		answer.on("error", () => {});
		for (let sent = 0; sent < 200; sent++) host.send(channel, new Uint8Array(WINDOW_BYTES));
		await eventually(() => host.wasClosed(channel));
		host.answer(other.channel);
		host.send(other.channel, Buffer.from("fine"));
		host.end(other.channel);
		expect(await other.answer).toMatchObject({ status: 200, body: "fine" });
	});

	it("sends too large a message loses its link, and may come back", async () => {
		const { answer } = await asked("/too-large");
		const gone = closed(host.link);
		host.link.send(new Uint8Array(WINDOW_BYTES + 1000));
		expect(await gone).toBe(1009);
		expect(await answer).toMatchObject({ status: 502 });
		await host.connect();
		await stillWorks();
	});

	it.each([
		["no JSON", "{"],
		["an unknown word", '{"version":2,"type":"please"}'],
		["too long a head", JSON.stringify({ version: 2, type: "ping", more: "x".repeat(17_000) })],
	])("says %s loses its link", async (_what, message) => {
		const gone = closed(host.link);
		host.link.send(message);
		expect(await gone).toBe(1002);
		expect(hub.logged.at(-1)).toBe(`relay: host ${host.id} broke the protocol, and has to connect again`);
		await host.connect();
		await stillWorks();
	});

	it("goes halfway cuts the answer, so that it isn't taken for whole", async () => {
		const { answer, channel } = await asked("/halfway");
		host.answer(channel);
		host.send(channel, new Uint8Array(10));
		await pause(20);
		host.link.terminate();
		expect(await answer).toBeInstanceOf(Error);
		await host.connect();
	});

	it("goes before it answered is told as such, at once", async () => {
		const { answer } = await asked("/gone");
		host.link.terminate();
		expect(await answer).toMatchObject({ status: 502 });
		await host.connect();
	});

	it("answers a body before a head, two heads, or another length than it says, costs that request alone", async () => {
		const first = await asked("/no-head");
		host.send(first.channel, new Uint8Array(1));
		expect(await first.answer).toMatchObject({ status: 502 });

		const second = await asked("/two-heads");
		host.answer(second.channel);
		host.answer(second.channel);
		expect(await second.answer).toBeInstanceOf(Error);

		for (const [path, length] of [
			["/longer", "1"],
			["/shorter", "5"],
		] as const) {
			const { answer, channel } = await asked(path);
			host.answer(channel, 200, [["content-length", length]]);
			host.send(channel, Buffer.from("abc"));
			host.end(channel);
			expect(await answer).toBeInstanceOf(Error);
		}
		await stillWorks();
	});

	it("sends headers that are none costs that request alone", async () => {
		for (const header of [
			["bad name", "x"],
			["x", "a\r\nset-cookie: b=c"],
		] as const) {
			const { answer, channel } = await asked("/bad-header");
			host.answer(channel, 200, [header]);
			expect(await answer).toMatchObject({ status: 502 });
			host.heard.length = 0;
		}
		await stillWorks();
	});

	it("speaks of channels that aren't open is not minded", async () => {
		host.say("00000000-0000-4000-8000-000000000000", { type: "credit", bytes: 5 });
		host.end("00000000-0000-4000-8000-000000000000");
		await stillWorks();
	});

	it("connects again takes the place of its old link", async () => {
		// The very words pi-env knows it by. Without them, two copies of a machine take the link from each other for ever.
		const gone = new Promise((resolve) => host.link.on("close", (code, reason) => resolve([code, String(reason)])));
		await expect(host.connect({ query: "" })).rejects.toThrow("409");
		await host.connect();
		expect(await gone).toEqual([1012, "Server host replaced"]);
		await stillWorks();
	});

	it("just left is waited for: what is asked meanwhile is there once it is back", async () => {
		host.link.terminate();
		await eventually(async () => !(await isOnline()));
		const gone = owner.start(at("/early-gone"));
		gone.end();
		const answer = owner.ask(at("/early"));
		const socket = owner.socket(at("/early-ws"));
		await pause(100);
		gone.destroy();
		await pause(20);
		await host.connect();
		const { connection_id: channel } = await host.opened("/early");
		host.answer(channel);
		host.end(channel);
		expect(await answer).toMatchObject({ status: 200 });
		await host.pair((await host.opened("/early-ws")).connection_id);
		await opened(socket);
		socket.terminate();
		const asked = host.heard.flatMap((heard) => (heard.type === "connection_open" ? [heard.request.path] : []));
		expect(asked).not.toContain("/early-gone");
	});

	it("rule 6: is back finds nobody waiting who may no longer come in", async () => {
		const lost = await ownerBrowser(hub);
		await visit(hub, lost, host, "mac");
		host.link.terminate();
		await eventually(async () => !(await isOnline()));
		const answer = lost.ask(at("/late"));
		const refused = expect(opened(lost.socket(at("/late-ws")))).rejects.toThrow("503");
		await pause(100);
		await lost.ask(`${hub.settings.hub}/api/sign-out`, post());
		await host.connect();
		expect(await answer).toMatchObject({ status: 503 });
		await refused;
		expect(host.heard.filter(({ type }) => type === "connection_open")).toEqual([]);
	});

	it("just left is offline to a page load after two seconds, before Pi's service worker shows an empty page", async () => {
		host.link.terminate();
		await eventually(async () => !(await isOnline()));
		const began = performance.now();
		expect((await owner.load(at("/"))).body).toContain("Mac is offline");
		expect(performance.now() - began).toBeLessThan(2_900);
		await host.connect();
	});

	it("just left is waited for by so many and no more", async () => {
		host.link.terminate();
		await eventually(async () => !(await isOnline()));
		let refused = 0;
		const asking = Array.from({ length: 600 }, () => {
			const sent = owner.start(at("/crowd"), { method: "POST" });
			sent.on("response", ({ statusCode }) => {
				if (statusCode === 503) refused++;
			});
			sent.end();
			return sent;
		});
		await eventually(() => refused === 88);
		for (const sent of asking) sent.destroy();
		await pause(100);
		expect(refused).toBe(88);
		await host.connect();
		await stillWorks();
	});

	it("left a while ago is offline, at once", async () => {
		host.link.terminate();
		await eventually(async () => !(await isOnline()));
		expect(await onceGivenUp(() => owner.ask(at("/off")))).toMatchObject({
			status: 503,
			body: '{"error":"offline"}',
		});
		await host.connect();
	});

	it("speaks another protocol is refused", async () => {
		await expect(host.connect({ protocol: "gangway.host.v9" })).rejects.toThrow("400");
	});
});

describe("a browser that", () => {
	it("reads slowly holds back its own download and no other", async () => {
		const reading = owner.open(at("/slow"));
		const { connection_id: channel } = await host.opened("/slow");
		host.answer(channel);
		const slow = await reading;
		slow.pause();
		// As a host does: no more than its window, and then as much as it gets credit for.
		const total = 20 * 1024 * 1024;
		const part = 64 * 1024;
		const credit = () => WINDOW_BYTES + host.credited(channel);
		let sent = 0;
		const send = () => {
			while (sent < total && sent + part <= credit()) {
				host.send(channel, new Uint8Array(part));
				sent += part;
			}
		};
		for (let round = 0; round < 30; round++) {
			send();
			await pause(10);
		}
		expect(sent).toBeLessThan(total / 2);
		await stillWorks();
		let got = 0;
		slow.on("data", (chunk: Buffer) => {
			got += chunk.byteLength;
		});
		slow.resume();
		await eventually(() => {
			send();
			return sent === total;
		});
		host.end(channel);
		await eventually(() => got === total && slow.complete);
	});

	it("leaves whole answers unread keeps the places they take in the hub", async () => {
		const window = async (path: string) => {
			const answer = owner.open(at(path));
			const opened = await host.opened(path);
			return { answer, channel: opened.connection_id, large: (opened.window ?? 0) > WINDOW_BYTES };
		};
		const unread = await Promise.all(Array.from({ length: 16 }, (_, count) => window(`/unread-${count}`)));
		expect(unread.every(({ large }) => large)).toBe(true);
		const answers = await Promise.all(
			unread.map(async ({ answer, channel }) => {
				host.answer(channel);
				(await answer).on("error", () => {});
				// As much as the hub and the connection take, so that some of it has to wait.
				let sent = 0;
				let stalled = 0;
				while (stalled < 20) {
					const room = host.credited(channel) + 1024 * 1024 - sent;
					stalled = room > 0 ? 0 : stalled + 1;
					for (let left = room; left > 0; left -= WINDOW_BYTES)
						host.send(channel, new Uint8Array(Math.min(left, WINDOW_BYTES)));
					sent += room;
					await pause(10);
				}
				host.end(channel);
				return answer;
			}),
		);
		await stillWorks();
		const next = await window("/after-unread");
		expect(next.large).toBe(false);
		for (const answer of answers) answer.destroy();
		await eventually(async () => {
			const again = await window(`/after-${Math.random()}`);
			host.answer(again.channel);
			host.end(again.channel);
			(await again.answer).resume();
			return again.large;
		});
		host.answer(next.channel);
		host.end(next.channel);
		(await next.answer).resume();
	});

	it("uploads much sends no more than the host takes", async () => {
		const upload = owner.start(at("/upload"), { method: "POST" });
		const answer = new Promise<number>((resolve) =>
			upload.on("response", (response) => resolve(response.statusCode ?? 0)),
		);
		const total = 5 * 1024 * 1024;
		upload.end(new Uint8Array(total));
		const { connection_id: channel, window } = await host.opened("/upload");
		await eventually(() => host.received(channel) === window);
		await pause(50);
		expect(host.received(channel)).toBe(window);
		let taken = 0;
		await eventually(() => {
			const now = host.received(channel);
			if (now > taken) host.say(channel, { type: "credit", bytes: now - taken });
			taken = now;
			return now === total;
		});
		await eventually(() => host.heard.some((heard) => heard.type === "end" && heard.channel === channel));
		host.answer(channel, 201);
		host.end(channel);
		expect(await answer).toBe(201);
	});

	it("is answered before it sent all gets that answer", async () => {
		const upload = owner.start(at("/refused"), { method: "POST" });
		const answer = new Promise<number>((resolve) =>
			upload.on("response", (response) => resolve(response.statusCode ?? 0)),
		);
		upload.end(new Uint8Array(3 * 1024 * 1024));
		const { connection_id: channel } = await host.opened("/refused");
		host.answer(channel, 413);
		host.end(channel);
		expect(await answer).toBe(413);
		await stillWorks();
	});

	it("leaves is told to the host", async () => {
		const asking = owner.start(at("/left"));
		asking.on("error", () => {});
		asking.end();
		const { connection_id: channel } = await host.opened("/left");
		asking.destroy();
		await eventually(() => host.wasClosed(channel));
	});

	it("sends an odd request harms nobody", async () => {
		const many = Object.fromEntries(Array.from({ length: 300 }, (_, at) => [`x-${at}`, "a"]));
		expect((await owner.ask(at("/many"), { headers: many })).status).toBe(400);
		await stillWorks();
	});
});

describe("a WebSocket", () => {
	it("is joined to the host's own socket, both ways, with the first protocol asked for", async () => {
		const socket = owner.socket(at("/ws"), ["one", "two"]);
		const { connection_id: channel, request } = await host.opened("/ws");
		expect(request.headers).toContainEqual(["Sec-WebSocket-Protocol", "one,two"]);
		const own = await host.pair(channel);
		await opened(socket);
		expect(socket.protocol).toBe("one");
		const echo = new Promise((resolve) =>
			socket.on("message", (data: Buffer, binary) => resolve([data.toString(), binary])),
		);
		own.on("message", (data: Buffer, binary) => own.send(data, { binary }));
		socket.send("hello");
		expect(await echo).toEqual(["hello", false]);
		const code = closed(socket);
		own.close(4001, "over");
		expect(await code).toBe(4001);
	});

	it("is paired once, by its own host", async () => {
		const socket = owner.socket(at("/once"));
		const { connection_id: channel } = await host.opened("/once");
		const vps = await connectHost(hub, owner, "VPS");
		await expect(host.pair(channel, vps.secret)).rejects.toThrow("403");
		await host.pair(channel);
		await opened(socket);
		await expect(host.pair(channel)).rejects.toThrow("404");
		socket.terminate();
	});

	it("is refused as the host refuses it", async () => {
		const refused = opened(owner.socket(at("/no")));
		const { connection_id: channel } = await host.opened("/no");
		host.say(channel, { type: "connection_close", code: 1008 });
		await expect(refused).rejects.toThrow("403");
	});

	it("a slow reader holds back only its own", async () => {
		const slow = owner.socket(at("/slow-ws"));
		const { connection_id: channel } = await host.opened("/slow-ws");
		const own = await host.pair(channel);
		await opened(slow);
		slow.pause();
		const part = new Uint8Array(256 * 1024);
		let taken = 0;
		for (let count = 0; count < 200; count++) own.send(part, () => taken++);
		await pause(300);
		// The rest waits at the host, not in the hub.
		expect(own.bufferedAmount).toBeGreaterThan(20 * 1024 * 1024);
		expect(taken).toBeLessThan(200);
		await stillWorks();
		slow.resume();
		await eventually(() => taken === 200);
		slow.terminate();
	});

	it("ends with the link", async () => {
		const socket = owner.socket(at("/ends"));
		const { connection_id: channel } = await host.opened("/ends");
		await host.pair(channel);
		await opened(socket);
		const code = closed(socket);
		host.link.terminate();
		expect(await code).toBe(1011);
		await host.connect();
	});
});

// The plugin's end of the link, with a real hub before it and a local server in Pi's place that does what Pi rarely does.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import { Browser } from "../../hub/test/support/browser.ts";
import { addComputer, connectHost, ownerBrowser, type TestHub, testHub } from "../../hub/test/support/hub.ts";
import { closed, eventually, opened } from "../../hub/test/support/scripted-host.ts";
import { encodeData, type Machines } from "../../protocol/index.ts";
import { askHub, nothing } from "../connection/hub-api.ts";
import { keepLink } from "../connection/link.ts";
import { Mark } from "../connection/mark.ts";
import type { LinkStatus } from "../contract.ts";

let hub: TestHub;
let owner: Browser;
let pi: Server;
let seen: LinkStatus[];
/** Each list of computers the hub told of. */
const told: Machines[] = [];
let stop: () => Promise<void>;
/** What keeps this Pi's link. */
let parts: Parameters<typeof keepLink>[0];
const mark = new Mark();
/** The dev servers that have an address, by the hub's name for each. */
const forwards = new Map<string, number>();
/** The webhooks here, as method and path. */
const webhooks = new Set<string>();
const answers = new Map<string, (request: IncomingMessage, response: ServerResponse) => void>();
const sockets = new Map<string, (socket: WebSocket, request: IncomingMessage) => void>();

beforeAll(async () => {
	pi = createServer((request, response) => {
		const answer = answers.get(request.url ?? "");
		if (answer === undefined) response.end("Pi");
		else answer(request, response);
	});
	const accepting = new WebSocketServer({ noServer: true });
	pi.on("upgrade", (request, socket, head) => {
		const take = sockets.get(request.url ?? "");
		if (take === undefined) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
		accepting.handleUpgrade(request, socket, head, (own) => take(own, request));
	});
	await new Promise<void>((resolve) => pi.listen(0, "127.0.0.1", resolve));

	hub = await testHub();
	owner = await ownerBrowser(hub);
	const { id: host, secret } = await connectHost(hub, owner, "Mac");
	seen = [];
	const stopping = new AbortController();
	parts = {
		membership: { hub: hub.settings.hub, host, secret },
		mark,
		forwarded: (forward) => forwards.get(forward),
		isWebhook: ({ method, path }) => webhooks.has(`${method} ${path}`),
		port: () => (pi.address() as AddressInfo).port,
		show: (status) => seen.push(status),
		computers: (all) => told.push(all),
		signIns: () => {},
		report: () => {},
	};
	const kept = keepLink(parts, stopping.signal);
	stop = () => {
		stopping.abort();
		return kept;
	};
	await eventually(() => seen.at(-1) === "online");
	await owner.load(hub.at("mac"));
});

afterAll(async () => {
	await stop();
	await hub.stop();
	pi.closeAllConnections();
	pi.close();
});

const at = (path: string) => `${hub.at("mac")}${path}`;

describe("a dev server here", () => {
	let program: Server;
	let port: number;
	let asked: IncomingMessage | undefined;
	const shop = (path: string) => hub.at("fwd--mac--shop") + path;

	beforeAll(async () => {
		program = createServer((request, response) => {
			asked = request;
			if (request.url === "/on") response.writeHead(302, { location: `http://localhost:${port}/next?a=1` });
			else response.setHeader("set-cookie", "mine=1");
			response.end("shop");
		});
		const accepting = new WebSocketServer({ server: program });
		accepting.on("connection", (socket, request) => socket.send(String(request.headers.origin)));
		// `localhost` is two addresses. Many programs listen on this one alone.
		await new Promise<void>((resolve) => program.listen(0, "::1", resolve));
		port = (program.address() as AddressInfo).port;
		forwards.set("shop", port);
		await owner.load(shop("/"));
	});
	afterAll(() => {
		program.closeAllConnections();
		program.close();
	});

	it("is asked as if it were opened here, with its own cookies and nothing of ours", async () => {
		const answer = await owner.ask(shop("/a"), {
			headers: { "x-gangway-principal": "x", "x-forwarded-for": "1.2.3.4" },
		});
		expect(answer).toMatchObject({ status: 200, body: "shop" });
		expect(asked?.headers).toMatchObject({
			host: `localhost:${port}`,
			cookie: "mine=1",
			"x-forwarded-host": new URL(shop("")).host,
			"x-forwarded-proto": "http",
		});
		expect(Object.keys(asked?.headers ?? {}).filter((name) => /gangway|forwarded-for/.test(name))).toEqual([]);
		await owner.ask(shop("/form"), { method: "POST", body: "a=1", headers: { "content-length": "3" } });
		expect(asked?.headers.origin).toBe(`http://localhost:${port}`);
	});

	it("leads on at its own address, and speaks through WebSockets", async () => {
		expect((await owner.ask(shop("/on"))).headers.location).toBe(shop("/next?a=1"));
		const socket = owner.socket(shop("/live"));
		expect(await new Promise((resolve) => socket.once("message", (data) => resolve(String(data))))).toBe(
			`http://localhost:${port}`,
		);
		socket.close();
	});

	it("is told apart from one that doesn't run, and from none, and is never Pi itself", async () => {
		forwards.set("off", 1);
		forwards.set("pi", (pi.address() as AddressInfo).port);
		expect(await owner.load(hub.at("fwd--mac--off"))).toMatchObject({
			status: 502,
			body: expect.stringContaining("Nothing is listening on port 1"),
		});
		for (const none of ["pi", "none"])
			expect(await owner.load(hub.at(`fwd--mac--${none}`)), none).toMatchObject({
				status: 404,
				body: expect.stringContaining("no address any more"),
			});
	});
});

describe("a request", () => {
	it("reaches Pi marked, as the owner's, without what the browser said of itself", async () => {
		let headers: IncomingMessage["headers"] = {};
		answers.set("/who", (request, response) => {
			headers = request.headers;
			response.end();
		});
		await owner.ask(at("/who"), {
			headers: { "x-gangway-secret": "mine", "x-gangway-principal": "guest", accept: "a/b" },
		});
		expect(headers).toMatchObject({
			accept: "a/b",
			"x-forwarded-host": new URL(hub.at("mac")).host,
			"x-gangway-principal": encodeURIComponent(JSON.stringify({ kind: "owner" })),
			"x-gangway-origin": hub.at("mac"),
		});
		expect(headers.cookie).toBeUndefined();
		expect(headers["x-gangway-secret"]).not.toBe("mine");
		const verified = mark.relay.verify({ headers: new Headers(headers as Record<string, string>) } as never);
		expect(verified).toEqual({ origin: hub.at("mac"), framer: hub.settings.hub });
		// Anyone on this computer can write the other headers.
		for (const secret of [undefined, "", "mine", "0".repeat(64)]) {
			const forged = new Headers(headers as Record<string, string>);
			forged.delete("x-gangway-secret");
			if (secret !== undefined) forged.set("x-gangway-secret", secret);
			expect(mark.relay.verify({ headers: forged } as never)).toBeUndefined();
		}
	});

	it("passes its body as it is, with or without a length, and without one where there is none", async () => {
		const got: string[] = [];
		answers.set("/body", (request, response) => {
			let body = "";
			request.on("data", (chunk) => {
				body += chunk;
			});
			request.on("end", () => {
				got.push(
					`${request.method} ${request.headers["content-length"] ?? request.headers["transfer-encoding"]} ${body}`,
				);
				response.end();
			});
		});
		await owner.ask(at("/body"), { method: "POST", body: "12345", headers: { "content-length": "5" } });
		await owner.ask(at("/body"), { method: "POST", body: "12345", headers: { "transfer-encoding": "chunked" } });
		await owner.ask(at("/body"));
		expect(got).toEqual(["POST 5 12345", "POST chunked 12345", "GET undefined "]);
	});

	it("can't carry a second request in a body that has no length", async () => {
		let hidden = false;
		answers.set("/hidden", (_request, response) => {
			hidden = true;
			response.end();
		});
		const sent = owner.start(at("/get"), { headers: { "transfer-encoding": "chunked" } });
		const failed = new Promise<number>((resolve) =>
			sent.on("response", (response) => resolve(response.statusCode ?? 0)),
		);
		sent.end("GET /hidden HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
		expect(await failed).toBe(502);
		expect(hidden).toBe(false);
	});

	it("is answered as Pi answers, also before Pi read it all", async () => {
		answers.set("/early", (_request, response) => {
			response.writeHead(413).end("too much");
		});
		const answer = await owner.ask(at("/early"), { method: "POST", body: "x".repeat(2_000_000) });
		expect(answer).toMatchObject({ status: 413, body: "too much" });
	});

	it("fails alone when Pi breaks off, or answers with more than fits", async () => {
		answers.set("/broken", (_request, response) => {
			response.write("half", () => response.destroy());
		});
		answers.set("/huge", (_request, response) => {
			response.writeHead(200, { "x-huge": "x".repeat(17_000) }).end();
		});
		answers.set("/many", (_request, response) => {
			response.writeHead(200, Array.from({ length: 300 }, (_, at) => [`x-${at}`, "a"]).flat()).end();
		});
		answers.set("/odd", (_request, response) => {
			response.writeHead(700).end();
		});
		answers.set("/dead", (request) => request.destroy());
		await expect(owner.ask(at("/broken"))).rejects.toThrow();
		for (const path of ["/huge", "/many", "/odd", "/dead"]) expect((await owner.ask(at(path))).status).toBe(502);
		expect((await owner.ask(at("/"))).body).toBe("Pi");
		expect(seen.filter((status) => status === "online")).toHaveLength(1);
	});

	it("ends at Pi when the browser leaves", async () => {
		let ended = false;
		answers.set("/watch", (_request, response) => {
			response.write("first");
			response.on("close", () => {
				ended = true;
			});
		});
		(await owner.open(at("/watch"))).destroy();
		await eventually(() => ended);
	});
});

describe("rule 10: a request of nobody", () => {
	const elsewhere = { origin: "https://elsewhere.example" };
	const send = (path: string, method = "POST", headers = {}) =>
		new Browser(hub.port).ask(at(path), {
			method,
			body: "ding",
			headers: { ...elsewhere, "content-length": "4", ...headers },
		});

	it("reaches Pi only at a webhook, asked each time, and hears the same of all else", async () => {
		const asked: string[] = [];
		for (const path of ["/x/acme.doorbell/ring", "/x/acme.doorbell/private"])
			answers.set(path, (request, response) => {
				asked.push(`${request.method} ${request.url}`);
				response.end("dong");
			});
		const refused = { status: 401, body: "Not signed in.\n" };
		const ring = "/x/acme.doorbell/ring";
		expect(await send(ring)).toMatchObject(refused);
		webhooks.add(`POST ${ring}`);
		expect(await send(ring)).toMatchObject({ status: 200, body: "dong" });
		const [other, none] = [await send("/x/acme.doorbell/private"), await send("/x/acme.doorbell/none")];
		for (const { headers } of [other, none]) delete headers.date;
		expect({ ...other, url: "" }).toEqual({ ...none, url: "" });
		expect(other).toMatchObject(refused);
		expect(await send(ring, "PUT")).toMatchObject(refused);
		expect((await send(ring, "HEAD")).status).toBe(401);
		webhooks.delete(`POST ${ring}`);
		expect(await send(ring)).toMatchObject(refused);
		expect(asked).toEqual([`POST ${ring}`]);
	});
});

describe("a WebSocket", () => {
	it("passes what Pi says at once, before anyone listened", async () => {
		sockets.set("/first", (socket) => {
			for (const word of ["one", "two", "three"]) socket.send(word);
		});
		const heard: string[] = [];
		const socket = owner.socket(at("/first"));
		socket.on("message", (data) => heard.push(String(data)));
		await opened(socket);
		await eventually(() => heard.length === 3);
		expect(heard).toEqual(["one", "two", "three"]);
		socket.close();
	});

	it("reaches Pi with every value of a header that came twice", async () => {
		let headers: IncomingMessage["headers"] = {};
		sockets.set("/twice", (socket, request) => {
			headers = request.headers;
			socket.close();
		});
		const asked = owner.start(at("/twice"), {
			headers: {
				connection: "Upgrade",
				upgrade: "websocket",
				"sec-websocket-version": "13",
				"sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==",
				origin: hub.at("mac"),
				"accept-language": ["de", "en"] as unknown as string,
			},
		});
		const joined = new Promise<void>((resolve) =>
			asked.on("upgrade", (_response, socket) => resolve(void socket.destroy())),
		);
		asked.end();
		await joined;
		expect(headers["accept-language"]).toBe("de, en");
	});

	it("closes with the code Pi closed it with, and is refused as Pi refuses it", async () => {
		sockets.set("/closes", (socket) => socket.close(4005, "enough"));
		const socket = owner.socket(at("/closes"));
		expect(await closed(socket)).toBe(4005);
		await expect(opened(owner.socket(at("/refused")))).rejects.toThrow("403");
	});
});

describe("the link", () => {
	it("brings the hub's computers when it comes up, also what changed while it was down", async () => {
		await eventually(() => told.length > 0);
		expect(told.at(-1)).toEqual([]);
		const { id } = await addComputer(hub, owner, "Attic");
		await eventually(() => told.at(-1)?.[0]?.name === "Attic");
		const before = told.length;
		await hub.restart();
		await eventually(() => told.length > before);
		expect(told.at(-1)).toEqual([{ id, name: "Attic" }]);
	});

	it("comes back after the hub restarted, and says so", async () => {
		await hub.restart();
		await eventually(() => seen.at(-1) === "online" && seen.at(-2) === "offline");
		expect((await owner.ask(at("/"))).body).toBe("Pi");
	});

	it("steps back for a copy of this Pi, and returns once that leaves", async () => {
		const copy: LinkStatus[] = [];
		const leaving = new AbortController();
		const kept = keepLink({ ...parts, show: (status) => copy.push(status) }, leaving.signal);
		// It asks again and again, and doesn't take the link back.
		await eventually(() => seen.filter((status) => status === "replaced").length >= 3);
		expect(copy).toEqual(["connecting", "online"]);
		leaving.abort();
		await kept;
		await eventually(() => seen.at(-1) === "online");
	});

	it("says when the hub doesn't know this Pi any more", async () => {
		const [mac] = JSON.parse((await owner.ask(`${hub.settings.hub}/api/pis`)).body);
		await owner.ask(`${hub.settings.hub}/api/hosts/${mac.id}`, { method: "DELETE" });
		await eventually(() => seen.at(-1) === "unknown");
	});
});

describe("before a hub that is broken or gone quiet, the link", () => {
	const scripted: { stop: () => Promise<void> }[] = [];
	afterEach(async () => {
		vi.useRealTimers();
		for (const { stop } of scripted.splice(0)) await stop();
	});

	/** A hub that does what a test says, and this Pi linked to it. */
	async function linked() {
		const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
		await new Promise((resolve) => server.on("listening", resolve));
		const hubs: WebSocket[] = [];
		const heard: string[] = [];
		server.on("connection", (socket) => {
			hubs.push(socket);
			socket.on("message", (data, binary) => heard.push(binary ? "bytes" : String(data)));
		});
		const states: LinkStatus[] = [];
		const why: string[] = [];
		const told: Machines[] = [];
		const stopping = new AbortController();
		const kept = keepLink(
			{
				membership: { hub: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, host: "h", secret: "s" },
				mark: new Mark(),
				forwarded: () => undefined,
				isWebhook: () => false,
				port: () => (pi.address() as AddressInfo).port,
				show: (status) => states.push(status),
				computers: (all) => told.push(all),
				signIns: () => {},
				report: (reason) => why.push(reason),
			},
			stopping.signal,
		);
		scripted.push({
			stop: async () => {
				stopping.abort();
				await kept;
				for (const socket of server.clients) socket.terminate();
				server.close();
			},
		});
		await eventually(() => hubs.length === 1 && states.at(-1) === "online");
		return { hub: hubs[0] as WebSocket, hubs, heard, states, why, told, stop: () => stopping.abort() };
	}

	const id = "00000000-0000-4000-8000-000000000001";
	const opening = {
		version: 2,
		type: "connection_open",
		connection_id: id,
		kind: "http",
		principal: { kind: "owner" },
		public_origin: "https://mac.example.com",
		request: { method: "POST", path: "/never", headers: [] },
		window: 1000,
	};

	it("starts afresh after a mistake in the protocol, and doesn't take it for a removal", async () => {
		const { hub, hubs, states, why } = await linked();
		hub.close(1002, "Protocol error");
		await eventually(() => hubs.length === 2 && states.at(-1) === "online");
		expect(states).toEqual(["connecting", "online", "offline", "online"]);
		expect(why).toEqual(["1002 Protocol error"]);
		// The same reason again, but the link had worked in between.
		hubs[1]?.close(1001, "Restart");
		await eventually(() => hubs.length === 3 && states.at(-1) === "online");
		hubs[2]?.close(1001, "Restart");
		await eventually(() => hubs.length === 4);
		expect(why).toEqual(["1002 Protocol error", "1001 Restart", "1001 Restart"]);
	});

	it("says when the hub is of another version, and asks it only rarely", async () => {
		const server = createServer();
		let asked = 0;
		server.on("upgrade", (_request, socket) => {
			asked++;
			socket.end("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		const states: LinkStatus[] = [];
		const stopping = new AbortController();
		const membership = { hub: `http://127.0.0.1:${port}`, host: "h", secret: "s" };
		const kept = keepLink({ ...parts, membership, show: (status) => states.push(status) }, stopping.signal);
		scripted.push({
			stop: async () => {
				stopping.abort();
				await kept;
				server.close();
			},
		});
		await eventually(() => states.at(-1) === "mismatched");
		// Any other hub would have been asked again by now.
		await new Promise((resolve) => setTimeout(resolve, 600));
		expect([asked, states]).toEqual([1, ["connecting", "mismatched"]]);
	});

	it("passes nothing on once it is given up here: whoever would hear it may be gone", async () => {
		const { hub, told, stop } = await linked();
		const machines = () => hub.send(JSON.stringify({ version: 2, type: "machines", machines: [] }));
		machines();
		await eventually(() => told.length === 1);
		const gone = closed(hub);
		machines();
		stop();
		await gone;
		expect(told).toHaveLength(1);
	});

	it("takes no more of a body than it said it can", async () => {
		answers.set("/never", (request) => request.pause());
		const { hub, heard } = await linked();
		hub.send(JSON.stringify(opening));
		hub.send(encodeData(id, new Uint8Array(1001)));
		await eventually(() => heard.length > 0);
		expect(JSON.parse(heard[0] ?? "")).toMatchObject({ type: "connection_close", code: 1008 });
	});

	it("is given up when the hub falls silent", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
		const { states, why } = await linked();
		for (let count = 0; count < 13; count++) vi.advanceTimersByTime(5_000);
		await eventually(() => states.at(-1) === "offline");
		expect(why).toEqual(["the hub fell silent"]);
	});
});

describe("a plain request to the hub", () => {
	/** Asks a server that answers with `answer`. */
	async function asking(answer: (response: ServerResponse) => void) {
		const asked: (string | undefined)[] = [];
		const server = createServer((request, response) => {
			asked.push(request.headers.authorization);
			answer(response);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		const got = await askHub(`http://127.0.0.1:${port}`, {
			method: "GET",
			path: "/",
			secret: "mine",
			answers: nothing,
		});
		server.close();
		server.closeAllConnections();
		return { got, asked };
	}

	it("takes its secret nowhere else, wherever it is sent on to", async () => {
		const elsewhere: string[] = [];
		const other = createServer((request, response) => {
			elsewhere.push(String(request.headers.authorization));
			response.end();
		});
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
		const { port } = other.address() as AddressInfo;
		const { got } = await asking((response) =>
			response.writeHead(307, { location: `http://127.0.0.1:${port}/` }).end(),
		);
		other.close();
		expect(got).toEqual({ kind: "refused", status: 307 });
		expect(elsewhere).toEqual([]);
	});

	it("goes over a connection of its own: one left from before may be dead", async () => {
		const server = createServer((_request, response) => void response.end("null"));
		let connections = 0;
		server.on("connection", () => connections++);
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		const ask = () => askHub(`http://127.0.0.1:${port}`, { method: "GET", path: "/", answers: nothing });
		expect([await ask(), await ask()]).toEqual(Array(2).fill({ kind: "answer", value: null }));
		expect(connections).toBe(2);
		// None is left, or this would never be told.
		await new Promise((resolve) => server.close(resolve));
	});

	it("reads no more than a hub ever answers", async () => {
		const { got } = await asking((response) => {
			response.write("n".repeat(300_000));
		});
		expect(got).toEqual({ kind: "refused", status: 200 });
	});
});

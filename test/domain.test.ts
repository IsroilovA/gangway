// Rule 4 in a real browser, as on a real domain. To a browser, all addresses at `example.com` are one site: it sends the
// cookies of one Pi along with what a page of another asks. At `*.localhost` it doesn't, so attacks there look stopped
// that nobody stopped. Here `*.example.com` leads to this computer, over https with a certificate made for the test.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { createServer, type Server } from "node:tls";
import { type PageInfo, parseHubMessage } from "@gangway/protocol";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeOwnerLink } from "../packages/hub/src/features/sign-in/owner-link.ts";
import { connectHost, ownerBrowser, type TestHub, testHub } from "../packages/hub/test/support/hub.ts";
import type { ScriptedHost } from "../packages/hub/test/support/scripted-host.ts";
import { publish } from "../packages/hub/test/support/upload.ts";
import { freePort } from "../scripts/local/free-port.ts";
import { startBrowser } from "./support/browser.ts";

let hub: TestHub;
let front: Server;
let browser: Browser;
/** The owner, signed in and at both Pis. */
let page: Page;
/** What reached the Pi under attack, as method and path. */
let reached: string[];
/** What crossed the wire, by path: the browser doesn't show what it was refused. */
type Crossed = { readonly site: string; readonly withVisit: boolean; readonly cookies: string; status?: number };
const crossed = new Map<string, Crossed>();
/** The cookies that a host got, by path. */
const cookiesAt = new Map<string, string>();

/** Notes the requests and answers on one connection, which come in turn. */
function note(near: Duplex, far: Duplex): void {
	const waiting: Crossed[] = [];
	near.on("data", (bytes: Buffer) => {
		const head = bytes.toString("latin1");
		const path = /^(?:GET|POST) ([^ ?]+)\S* HTTP/.exec(head)?.[1];
		if (path === undefined) return;
		const site = /^sec-fetch-site: (.+)\r$/im.exec(head)?.[1] ?? "";
		const cookies = /^cookie: (.*)\r$/im.exec(head)?.[1] ?? "";
		const request: Crossed = { site, withVisit: cookies.includes("__Host-visit="), cookies };
		crossed.set(path, request);
		waiting.push(request);
	});
	far.on("data", (bytes: Buffer) => {
		const status = /^HTTP\/1\.1 (\d+)/.exec(bytes.toString("latin1"))?.[1];
		const request = status === undefined ? undefined : waiting.shift();
		if (request !== undefined) request.status = Number(status);
	});
}

/** Answers all a host is asked: Pi's sign-in route and a page, with a service worker that passes everything on. */
function answers(host: ScriptedHost, name: string, asked: string[]): void {
	host.link.on("message", (data: Buffer, binary) => {
		const message = binary ? undefined : parseHubMessage(data.toString("utf8"));
		if (message?.type !== "connection_open" || message.kind !== "http") return;
		const { method, path, headers } = message.request;
		cookiesAt.set(path, headers.find(([header]) => header.toLowerCase() === "cookie")?.[1] ?? "");
		asked.push(`${method} ${path}`);
		const worker = path === "/sw.js";
		host.answer(message.connection_id, 200, [["content-type", worker ? "text/javascript" : "text/html"]]);
		const body = worker
			? "self.onactivate=(e)=>e.waitUntil(clients.claim());self.onfetch=(e)=>e.respondWith(fetch(e.request))"
			: `<!doctype html><h1>the page of ${name}</h1>`;
		host.send(message.connection_id, Buffer.from(body));
		host.end(message.connection_id);
	});
}

beforeAll(async () => {
	const [listen, port] = [await freePort(), await freePort()];
	const folder = mkdtempSync(join(tmpdir(), "gangway-https-"));
	const files = { key: join(folder, "key"), cert: join(folder, "cert") };
	// Node makes keys, but no certificates.
	const made = spawnSync("openssl", [
		..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=example.com".split(" "),
		...["-addext", "subjectAltName=DNS:*.example.com", "-keyout", files.key, "-out", files.cert],
	]);
	if (made.status !== 0) throw new Error(`openssl: ${made.stderr}`);
	front = createServer({ key: readFileSync(files.key), cert: readFileSync(files.cert) }, (near) => {
		const far = connect(listen, "127.0.0.1");
		note(near, far);
		near.pipe(far).pipe(near);
		near.on("error", () => far.destroy());
		far.on("error", () => near.destroy());
	});
	rmSync(folder, { recursive: true });
	await new Promise<void>((resolve) => front.listen(port, "127.0.0.1", resolve));

	hub = await testHub({
		HUB_URL: `https://hub.example.com:${port}`,
		PI_DOMAIN: "example.com",
		LISTEN: `127.0.0.1:${listen}`,
	});
	const owner = await ownerBrowser(hub);
	reached = [];
	for (const name of ["mac", "vps"]) {
		const host = await connectHost(hub, owner, name);
		await host.connect();
		answers(host, name, name === "mac" ? reached : []);
	}

	browser = await startBrowser(["--host-resolver-rules=MAP *.example.com 127.0.0.1", "--ignore-certificate-errors"]);
	page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
	await page.goto(await makeOwnerLink(hub.settings));
	for (const name of ["mac", "vps"]) {
		await page.goto(hub.at(name));
		await page.getByText(`the page of ${name}`).waitFor();
	}
});

afterAll(async () => {
	await browser?.close();
	await hub?.stop();
	front?.close();
});

const ATTACKS = ["/fetch", "/no-cors", "/post", "/image", "/form-get", "/form-post", "/socket"];

/** All the ways a page has to ask something of another address, each at a path of its own. */
async function attack(from: Page, origin: string): Promise<void> {
	await from.evaluate(async (origin) => {
		const quietly = (asked: Promise<unknown>) => asked.catch(() => {});
		await quietly(fetch(`${origin}/fetch`, { credentials: "include" }));
		await quietly(fetch(`${origin}/no-cors`, { mode: "no-cors", credentials: "include" }));
		await quietly(fetch(`${origin}/post`, { method: "POST", mode: "no-cors", credentials: "include", body: "x" }));
		await new Promise((resolve) => {
			const image = new Image();
			image.onerror = resolve;
			image.src = `${origin}/image`;
		});
		await new Promise((resolve) => {
			const socket = new WebSocket(`${origin.replace("https", "wss")}/socket`);
			socket.onerror = resolve;
			socket.onopen = resolve;
		});
		const frame = document.createElement("iframe");
		frame.name = "target";
		document.body.append(frame);
		for (const method of ["get", "post"]) {
			const form = document.createElement("form");
			Object.assign(form, { method, action: `${origin}/form-${method}`, target: "target" });
			document.body.append(form);
			const loaded = new Promise((resolve) => {
				frame.onload = resolve;
			});
			form.submit();
			await loaded;
		}
		// Another round has a target of its own.
		frame.remove();
	}, origin);
}

const mac = (path: string) => hub.at("mac") + path;

describe("rule 4: a page of one Pi", () => {
	it("is of the same site as another, so its requests carry the owner's cookies", async () => {
		await page.evaluate(
			(url) => fetch(url, { mode: "no-cors", credentials: "include" }).catch(() => {}),
			mac("/proof"),
		);
		// Were this not so, the rest of this file would prove nothing.
		expect(crossed.get("/proof")).toMatchObject({ site: "same-site", withVisit: true });
	});

	it("gets nothing to another Pi", async () => {
		reached.length = 0;
		await attack(page, hub.at("mac"));
		expect(reached).toEqual([]);
		for (const path of ATTACKS) expect(crossed.get(path), path).toMatchObject({ withVisit: true, status: 403 });
	});

	it("shows no other Pi in a frame, even where that Pi's own service worker would let it", async () => {
		const own = await page.context().newPage();
		await own.goto(mac("/"));
		await own.evaluate(async () => {
			await navigator.serviceWorker.register("/sw.js");
			await navigator.serviceWorker.ready;
		});
		reached.length = 0;
		await page.evaluate(async (url) => {
			const frame = document.createElement("iframe");
			frame.id = "framed";
			const loaded = new Promise((resolve) => {
				frame.onload = resolve;
			});
			frame.src = url;
			document.body.append(frame);
			await loaded;
		}, mac("/framed"));
		// It got as far as the Pi: only what the hub adds to the answer stops it.
		expect(reached).toEqual(["GET /framed"]);
		const frame = await (await page.$("#framed"))?.contentFrame();
		expect(await frame?.evaluate(() => document.body.innerText)).not.toContain("the page of mac");
		// So that what follows meets the hub itself.
		await own.evaluate(async () => (await navigator.serviceWorker.ready).unregister());
		await own.close();
	});

	it("does nothing at the hub, and signs nobody out", async () => {
		await page.evaluate(
			async ({ hubUrl, macUrl }) => {
				const quietly = (asked: Promise<unknown>) => asked.catch(() => {});
				const sent = { method: "POST", mode: "no-cors", credentials: "include" } as const;
				await quietly(fetch(`${hubUrl}/api/pis`, { credentials: "include" }));
				await quietly(fetch(`${hubUrl}/api/sign-out`, sent));
				await quietly(fetch(`${macUrl}/__leave`, { mode: "no-cors", credentials: "include" }));
				await quietly(fetch(`${macUrl}/__pis`, { credentials: "include" }));
			},
			{ hubUrl: hub.settings.hub, macUrl: hub.at("mac") },
		);
		for (const path of ["/api/pis", "/api/sign-out", "/__leave", "/__pis"])
			expect(crossed.get(path)?.status, path).toBe(403);
		// Not by a link either.
		await page.evaluate((url) => location.assign(url), mac("/__leave"));
		await page.waitForURL(mac("/__leave"));
		await page.goto(mac("/still-in"));
		await page.getByText("the page of mac").waitFor();
	});
});

describe("rule 4: a dev server's page, with the owner signed in at the hub and at the Pis", () => {
	let site: Page;
	const shop = () => hub.at("fwd--vps--shop");

	beforeAll(async () => {
		// Another of the same computer's, and one of the other's.
		for (const at of ["fwd--vps--other", "fwd--mac--shop"]) {
			await page.goto(hub.at(at));
			await page.getByText("the page of").waitFor();
		}
		site = await page.context().newPage();
		await site.goto(shop());
		await site.getByText("the page of vps").waitFor();
	});

	it("reaches neither the hub, a Pi nor another dev server, although the owner's cookies go along", async () => {
		for (const [origin, cookie] of [
			[hub.at("mac"), "__Host-visit="],
			[hub.at("vps"), "__Host-visit="],
			[hub.at("fwd--mac--shop"), "__Host-visit="],
			[hub.at("fwd--vps--other"), "__Host-visit="],
			[hub.settings.hub, "__Host-hub.session_token="],
		] as const) {
			crossed.clear();
			reached.length = 0;
			await attack(site, origin);
			expect(reached, origin).toEqual([]);
			for (const path of ATTACKS) {
				expect(crossed.get(path)?.cookies, `${origin}${path}`).toContain(cookie);
				expect([403, 404], `${origin}${path}`).toContain(crossed.get(path)?.status);
			}
		}
	});

	it("does nothing at the hub: no computer is added, removed or named by it", async () => {
		const sent = await site.evaluate(async (hubUrl) => {
			const quietly = (asked: Promise<unknown>) =>
				asked.then(
					() => "answered",
					() => "refused",
				);
			const post = { method: "POST", mode: "no-cors", credentials: "include" } as const;
			return [
				await quietly(fetch(`${hubUrl}/api/computers`, { credentials: "include" })),
				await quietly(fetch(`${hubUrl}/api/computers/command`, { ...post, mode: "cors" })),
				await quietly(fetch(`${hubUrl}/api/sign-out`, post)),
			];
		}, hub.settings.hub);
		expect(sent.slice(0, 2)).toEqual(["refused", "refused"]);
		for (const path of ["/api/computers", "/api/computers/command", "/api/sign-out"])
			expect(crossed.get(path)?.status, path).toBe(403);
	});

	it("is reached by no other page, a Pi's neither", async () => {
		await page.goto(hub.at("mac"));
		await page.getByText("the page of mac").waitFor();
		crossed.clear();
		await attack(page, shop());
		for (const path of ATTACKS) expect(crossed.get(path), path).toMatchObject({ withVisit: true, status: 403 });
	});

	it("never gets the cookie that lets its owner in", async () => {
		await site.evaluate(() => fetch("/own"));
		expect(crossed.get("/own")?.cookies).toContain("__Host-visit=");
		expect(cookiesAt.get("/own")).toBe("");
	});
});

describe("rule 4: a published page, with the owner signed in at the hub and at the Pis", () => {
	let host: ScriptedHost;
	let site: Page;
	let mine: PageInfo;

	beforeAll(async () => {
		host = await connectHost(hub, await ownerBrowser(hub), "publisher");
		const files = { "index.html": "<h1>a published page</h1>", "sw.js": "" };
		const open = await publish(hub, host, { public: true, files });
		mine = await publish(hub, host, { files: { "index.html": "<h1>for me alone</h1>" } });
		site = await page.context().newPage();
		await site.goto(mine.address);
		await site.getByText("for me alone").waitFor();
		await site.goto(open.address);
		await site.getByText("a published page").waitFor();
	});

	it("gets no cookie of theirs", async () => {
		await site.evaluate(() => fetch("/own"));
		expect(crossed.get("/own")).toMatchObject({ site: "same-origin", cookies: "" });
	});

	it("reaches neither a Pi, the hub nor a private page, although the owner's cookies go along", async () => {
		for (const [origin, cookie] of [
			[hub.at("mac"), "__Host-visit="],
			[hub.settings.hub, "__Host-hub.session_token="],
			[mine.address, "__Host-visit="],
		] as const) {
			crossed.clear();
			reached.length = 0;
			await attack(site, origin);
			expect(reached).toEqual([]);
			for (const path of ATTACKS) {
				const asked = crossed.get(path);
				expect(asked?.cookies, `${origin}${path}`).toContain(cookie);
				// There is nothing at these paths, at the hub and the page. The real ones follow.
				expect([403, 404], `${origin}${path}`).toContain(asked?.status);
			}
		}
	});

	it("changes nothing at the hub, and learns nothing from it or a private page", async () => {
		const id = new URL(mine.address).host.slice("page--".length).split(".")[0];
		const answers = await site.evaluate(
			async ({ hubUrl, id, mine }) => {
				const quietly = (asked: Promise<Response>) =>
					asked.then(
						(answer) => answer.type,
						() => "refused",
					);
				const sent = { method: "POST", mode: "no-cors", credentials: "include", body: '{"public":true}' } as const;
				return [
					await quietly(fetch(`${hubUrl}/api/pages`, { credentials: "include" })),
					await quietly(fetch(`${hubUrl}/api/pis`, { credentials: "include" })),
					await quietly(fetch(`${mine}/index.html`, { credentials: "include" })),
					await quietly(fetch(`${mine}/index.html`, { credentials: "include", mode: "no-cors" })),
					await quietly(fetch(`${hubUrl}/api/pages/${id}`, sent)),
					await quietly(fetch(`${hubUrl}/api/sign-out`, sent)),
				];
			},
			{ hubUrl: hub.settings.hub, id, mine: mine.address },
		);
		expect(answers.slice(0, 3)).toEqual(["refused", "refused", "refused"]);
		for (const path of ["/index.html", "/api/pages", "/api/pis", `/api/pages/${id}`, "/api/sign-out"])
			expect(crossed.get(path)?.status, path).toBe(403);
	});

	it("holds no window of theirs, plants no cookie that counts, and leaves no service worker behind", async () => {
		const [window] = await Promise.all([
			site.context().waitForEvent("page"),
			site.evaluate((url) => {
				Object.assign(globalThis, { theirs: open(url) });
			}, hub.settings.hub),
		]);
		await window.waitForLoadState();
		// The hub's page is there, and the one that opened it can't touch it.
		expect(new URL(window.url()).origin).toBe(hub.settings.hub);
		expect(await site.evaluate(() => (globalThis as unknown as { theirs: Window }).theirs.closed)).toBe(true);
		await window.close();

		const worker = await site.evaluate(() =>
			navigator.serviceWorker.register("/sw.js").then(
				() => "registered",
				() => "refused",
			),
		);
		expect(worker).toBe("refused");
		await site.evaluate(() => {
			for (const name of ["__Host-visit", "__Host-hub.session_token", "visit"]) {
				// biome-ignore lint/suspicious/noDocumentCookie: as an attacker would.
				document.cookie = `${name}=planted; Domain=example.com; Path=/; Secure`;
			}
		});
		await page.goto(mac("/after"));
		await page.getByText("the page of mac").waitFor();
		expect(crossed.get("/after")?.cookies).not.toMatch(/__Host-visit=planted/);
	});

	it("shows none of them in a frame", async () => {
		for (const url of [hub.settings.hub, mac("/"), mine.address]) {
			const text = await site.evaluate(async (src) => {
				const frame = document.createElement("iframe");
				const loaded = new Promise((resolve) => {
					frame.onload = resolve;
				});
				frame.src = src;
				document.body.append(frame);
				await loaded;
				// Of another address, so not to be read from here either way.
				return frame.contentDocument?.body.innerText ?? "";
			}, url);
			expect(text).toBe("");
		}
		const shown = await Promise.all(site.frames().map((frame) => frame.evaluate(() => document.body.innerText)));
		expect(shown.join()).not.toMatch(/the page of mac|for me alone|Pis/);
	});
});

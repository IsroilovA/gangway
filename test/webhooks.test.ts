// Webhooks with a real Pi: a plugin that knows nothing of Gangway hears from senders that can't sign in, and nobody gets
// anything else by that way.

import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freePort } from "../scripts/local/free-port.ts";
import { type Stack, startStack } from "../scripts/local/stack.ts";
import { startBrowser } from "./support/browser.ts";
import { arrived, connectPi, signIn } from "./support/person.ts";

let stack: Stack;
let browser: Browser;
/** The owner, signed in and at the Pi. */
let owner: Page;
/** The plugin in the README, as someone copies it. */
let example: string;
const PI = () => stack.hub.replace("hub.", "doorbell.");
const at = (route: string) => `/x/acme.probe/${route}`;

beforeAll(async () => {
	stack = await startStack({ names: ["webhooks"], port: await freePort(), say: () => {} });
	const [pi] = stack.pis;
	pi?.run("plugin", "install", fileURLToPath(new URL("support/probe", import.meta.url)), "--yes");
	example = mkdtempSync(join(tmpdir(), "gangway-example-"));
	const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
	writeFileSync(join(example, "server.ts"), /```ts\n(.+?)```/s.exec(readme)?.[1] ?? "");
	const about = { name: "acme.doorbell", version: "1.0.0", title: "Doorbell", description: "The README's." };
	writeFileSync(join(example, "plugin.json"), JSON.stringify(about));
	pi?.run("plugin", "install", example, "--yes");
	browser = await startBrowser();
	const home = await (await browser.newContext()).newPage();
	owner = await (await browser.newContext()).newPage();
	await connectPi(home, owner, pi?.link ?? "", { hub: stack.hub, name: "Doorbell" });
	await signIn(owner);
	await owner.getByRole("button", { name: "Connect" }).click();
	await owner.locator('[data-status="online"]').waitFor({ timeout: 60_000 });
	await owner.getByRole("link", { name: /Doorbell/ }).click();
	await arrived(owner, PI());
});

afterAll(async () => {
	await browser?.close();
	await stack?.stop();
	if (example !== undefined) rmSync(example, { recursive: true, force: true });
});

type Answer = { readonly status: number; readonly headers: object; readonly body: string };

/** Sends as a device does. */
function send(route: string, { method = "POST", headers = {}, body = Buffer.alloc(0) } = {}): Promise<Answer> {
	const { host, port } = new URL(PI());
	const { promise, resolve, reject } = Promise.withResolvers<Answer>();
	const sent = request(
		{
			host: "127.0.0.1",
			port,
			path: route.startsWith("/") ? route : at(route),
			method,
			headers: { host, ...headers },
			agent: false,
		},
		async (response) => {
			const chunks: Buffer[] = [];
			for await (const chunk of response) chunks.push(chunk);
			const { date: _, ...headers } = response.headers;
			resolve({ status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") });
		},
	);
	sent.on("error", reject);
	sent.end(body);
	return promise;
}
/** Which of the plugin's routes ran so far. */
const ran = async (): Promise<readonly string[]> => JSON.parse((await send("ran", { method: "GET" })).body);

describe("rule 10: a webhook", () => {
	it("reaches a plugin's marked route byte for byte, with its headers, as nobody's", async () => {
		const body = randomBytes(3 * 1024 * 1024);
		const headers = {
			"content-type": "application/x-made-up",
			"x-hub-signature-256": `sha256=${"ab".repeat(32)}`,
			authorization: "Bearer s3cret",
			"content-length": String(body.byteLength),
		};
		const answer = await send("echo", { body, headers: { ...headers, cookie: "a=b" } });
		expect(answer.status).toBe(200);
		const got = JSON.parse(answer.body);
		expect(got).toMatchObject({ hash: createHash("sha256").update(body).digest("hex"), headers, isSomeone: false });
		expect(got.headers).not.toHaveProperty("cookie");
	});

	it("reaches no other route, also not one that is only public, and can't tell them from none", async () => {
		const before = await ran();
		const none = await send("none");
		expect(none.status).toBe(401);
		for (const route of ["private", "public", "echo/more"]) expect(await send(route), route).toEqual(none);
		expect(await send("echo", { method: "PUT" })).toEqual(none);
		expect(await ran()).toEqual(before);
	});

	it("rule 4: from another site's page gains nothing by the owner's visit, which the browser sends along", async () => {
		const cookies = await owner.context().cookies(PI());
		const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
		expect(cookie).toContain("__Host-visit=");
		const from = (origin: string, site: string) => ({ headers: { cookie, origin, "sec-fetch-site": site } });
		const before = await ran();
		for (const site of ["same-site", "cross-site"]) {
			const elsewhere = from("http://elsewhere.gangway.localhost", site);
			expect(JSON.parse((await send("echo", elsewhere)).body)).toMatchObject({ isSomeone: false });
			for (const route of ["private", "public"]) expect((await send(route, elsewhere)).status, route).toBe(401);
		}
		expect(await ran()).toEqual([...before, at("echo"), at("echo")]);
		// The same cookie from the Pi's own page: it is the page that counts.
		expect((await send("public", from(PI(), "same-origin"))).status).toBe(200);
	});
});

describe("the plugin in the README", () => {
	const body = Buffer.from('{"action": "opened", "name": "Grüße"}\n');
	const ring = (signature?: string, sent = body) => {
		const headers = signature === undefined ? {} : { "x-hub-signature-256": signature };
		return send("/x/acme.doorbell/ring", { body: sent, headers }).then(({ status }) => status);
	};
	const signed = (secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
	const keep = (secret: string) => writeFileSync(join(stack.pis[0]?.home ?? "", ".doorbell-secret"), secret);

	it("takes what is signed with its secret, and nothing else", async () => {
		// Before there is a secret, nothing is.
		expect(await ring(signed(""))).toBe(500);
		keep("\n");
		expect(await ring(signed(""))).toBe(500);
		const secret = randomBytes(32).toString("hex");
		keep(`${secret}\n`);
		expect(await ring(signed(secret))).toBe(200);
		expect(await ring(signed("another"))).toBe(401);
		expect(await ring(signed(secret), Buffer.concat([body, body]))).toBe(401);
		for (const wrong of [
			undefined,
			"",
			"sha256=",
			signed(secret).slice(0, -1),
			signed(secret).replace("sha256=", ""),
		])
			expect(await ring(wrong), wrong).toBe(401);
	});
});

describe("rule 9: a flood of webhooks", () => {
	it("ends at its limits, and keeps out neither the owner nor someone who joins", async () => {
		const { port, host } = new URL(PI());
		const statuses: number[] = [];
		const sending = Array.from({ length: 320 }, () => {
			const path = at("silent");
			const sent = request({ host: "127.0.0.1", port, path, method: "POST", headers: { host }, agent: false });
			sent.on("response", (response) => {
				response.resume();
				statuses.push(response.statusCode ?? 0);
			});
			sent.on("error", () => {});
			sent.end();
			return sent;
		});
		await expect.poll(() => statuses.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(320 - 32);
		expect(new Set(statuses)).toEqual(new Set([429]));
		expect(statuses).toHaveLength(320 - 32);

		await owner.reload();
		await arrived(owner, PI());
		await owner.getByRole("button", { name: "Coding" }).click();
		const guest = await (await browser.newContext()).newPage();
		await guest.goto(`${PI()}/_pi-roam/invite/some.secret`);
		await guest.getByRole("link", { name: "Continue", exact: true }).click();
		await guest.getByText("This link is used up").waitFor();
		// All of it while the flood holds what it may.
		expect(statuses).toHaveLength(320 - 32);
		for (const sent of sending) sent.destroy();
	});
});

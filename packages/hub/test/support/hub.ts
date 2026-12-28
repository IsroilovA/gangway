// A hub on this computer for one test file, and its owner signed in by the one-time link.

import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PI_ENV_LINK } from "@gangway/protocol";
import { vi } from "vitest";
import { freePort } from "../../../../scripts/local/free-port.ts";
import { CLIENT } from "../../../../scripts/local/provider.ts";
import { layFromPi } from "../../from-pi.ts";
import { addressOf } from "../../src/core/places.ts";
import { hashOf } from "../../src/core/random.ts";
import { readSettings, type Settings } from "../../src/core/settings.ts";
import { makeOwnerLink } from "../../src/features/sign-in/owner-link.ts";
import { startHub } from "../../src/hub.ts";
import { ADDRESS_HEADER, Browser, type Page } from "./browser.ts";
import { closed, opened, ScriptedHost } from "./scripted-host.ts";

export const OWNER = "owner@example.com";

export type TestHub = {
	readonly settings: Settings;
	readonly port: number;
	/** What the hub logged. */
	readonly logged: string[];
	/** The address of a host by its label. */
	readonly at: (label: string) => string;
	/** The hub's housekeeping, now. */
	readonly tidy: () => void;
	/** `meanwhile`: what happens while it is away. */
	readonly restart: (meanwhile?: () => Promise<void>) => Promise<void>;
	readonly stop: () => Promise<void>;
};

/** `changed`: the settings as no environment says them. `built`: its real pages, in their folder. */
export async function testHub(
	env: Readonly<Record<string, string>> = {},
	changed: (settings: Settings) => Settings = (settings) => settings,
	built?: string,
): Promise<TestHub> {
	const port = await freePort();
	const folder = mkdtempSync(join(tmpdir(), "gangway-test-"));
	const pages = built ?? layPages(join(folder, "pages"));
	const read = readSettings({
		HUB_URL: `http://hub.localhost:${port}`,
		PI_DOMAIN: "localhost",
		LISTEN: `127.0.0.1:${port}`,
		DATA_FOLDER: join(folder, "data"),
		HUB_SECRET: randomBytes(32).toString("hex"),
		OWNER_EMAIL: OWNER,
		ADDRESS_HEADER,
		...env,
	});
	const settings = changed(read);
	const logged: string[] = [];
	const log = {
		info: (line: string) => void logged.push(line),
		failed: (what: string, error: unknown) => void logged.push(`${what}: ${String(error)}`),
	};
	let hub = await startHub(settings, log, pages);
	return {
		settings,
		port: "port" in settings.listen ? settings.listen.port : 0,
		logged,
		at: (label) => addressOf(settings, label),
		tidy: () => hub.tidy(),
		restart: async (meanwhile) => {
			await hub.stop();
			await meanwhile?.();
			hub = await startHub(settings, log, pages);
		},
		stop: async () => {
			await hub.stop();
			rmSync(folder, { recursive: true, force: true });
		},
	};
}

/** Pages that only say that they are, and what the build lays beside its own. */
function layPages(folder: string): string {
	mkdirSync(join(folder, "assets"), { recursive: true });
	writeFileSync(join(folder, "index.html"), "<!doctype html>the hub's page");
	writeFileSync(join(folder, "assets", "app.js"), "// the app");
	cpSync(fileURLToPath(new URL("../../src/core/web/public", import.meta.url)), folder, { recursive: true });
	layFromPi(folder);
	return folder;
}

/** A browser the owner is signed in with. */
export async function ownerBrowser(hub: TestHub): Promise<Browser> {
	const browser = new Browser(hub.port);
	const page = await browser.load(await makeOwnerLink(hub.settings));
	if (page.url !== `${hub.settings.hub}/`) throw new Error(`the link led to ${page.url}`);
	return browser;
}

export const post = (body?: unknown) => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: body === undefined ? "" : JSON.stringify(body),
});

/** The settings of a local provider `id`. */
export const providerEnv = (id: string, discoveryUrl: string, more: Readonly<Record<string, string>> = {}) =>
	Object.fromEntries(
		Object.entries({ CLIENT_ID: CLIENT.id, CLIENT_SECRET: CLIENT.secret, DISCOVERY_URL: discoveryUrl, ...more }).map(
			([name, value]) => [`SIGN_IN_${id.toUpperCase()}_${name}`, value],
		),
	);

/** Signs in as `name` at provider `id`, by its form. */
export async function signInAt(hub: TestHub, browser: Browser, id: string, name: string, next?: string): Promise<Page> {
	const started = await browser.ask(`${hub.settings.hub}/api/sign-in`, post({ provider: id, next }));
	return proveAs(browser, await browser.load(JSON.parse(started.body).url), name);
}

/** Fills in a provider's `form` as `name`, and goes where that leads. A provider that still knew them showed none. */
export async function proveAs(browser: Browser, form: Page, name: string): Promise<Page> {
	const action = /action="([^"]+)"/.exec(form.body)?.[1];
	if (action === undefined) return form;
	const answer = await browser.ask(new URL(action, form.url).href, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ prompt: "login", login: name, password: "x" }).toString(),
	});
	return browser.load(new URL(answer.headers.location ?? "", form.url).href);
}

/** Runs `act` later than any host that left is still waited for. */
export async function onceGivenUp<T>(act: () => Promise<T>): Promise<T> {
	vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11_000 });
	return act().finally(() => vi.useRealTimers());
}

/** Goes through the way in to `host` at `label`, up to the page the hub sends to the host. */
export async function visit(hub: TestHub, browser: Browser, host: ScriptedHost, label: string, path = "/") {
	const loaded = browser.load(hub.at(label) + path);
	const { connection_id: channel } = await host.opened("/_pi-roam/sign-in/gangway/");
	host.answer(channel);
	host.end(channel);
	const page = await loaded;
	host.heard.length = 0;
	return page;
}

/** A download that is under way and a WebSocket that is open, at `host`, which `browser` visits. */
export async function openBoth(hub: TestHub, browser: Browser, host: ScriptedHost, label: string) {
	const download = browser.open(`${hub.at(label)}/download`);
	const first = (await host.opened("/download")).connection_id;
	host.answer(first);
	host.send(first, new Uint8Array(1000));
	const answer = await download;
	const cut = new Promise<boolean>((resolve) => {
		answer.on("close", () => resolve(!answer.complete));
		answer.on("error", () => {});
		answer.resume();
	});
	const socket = browser.socket(`${hub.at(label)}/socket`);
	const second = (await host.opened("/socket")).connection_id;
	const own = await host.pair(second);
	await opened(socket);
	host.heard.length = 0;
	return { cut, socket: closed(socket), own: closed(own), channel: first };
}

/** `fields` as pi-env sends them. */
export const form = (fields: Readonly<Record<string, string>>) => ({
	method: "POST",
	headers: { "content-type": "application/x-www-form-urlencoded" },
	body: new URLSearchParams(fields).toString(),
});

/** Asks to add a computer with `code`, as pi-env does. */
export const enroll = (hub: TestHub, code: string, server_id: string = randomUUID(), name = "Attic") =>
	new Browser(hub.port).ask(
		`${hub.settings.hub}/v1/oauth/token`,
		form({
			grant_type: "urn:radius:params:oauth:grant-type:enrollment_code",
			client_id: "pi-env",
			...{ code, server_id, name },
		}),
	);

/** A code to add a computer with, out of the command the hub gives `owner`. */
export async function codeOf(hub: TestHub, owner: Browser): Promise<string> {
	const { command } = JSON.parse((await owner.ask(`${hub.settings.hub}/api/computers/command`, post())).body);
	return /GANGWAY_CODE=(\S+) sh$/.exec(command)?.[1] ?? "";
}

/** A computer that is added and linked, and does what a test says. */
export async function addComputer(hub: TestHub, owner: Browser, name = "Attic"): Promise<ScriptedHost> {
	const added = await enroll(hub, await codeOf(hub, owner), randomUUID(), name);
	const { server_id, access_token } = JSON.parse(added.body);
	const host = new ScriptedHost(hub.port, new URL(hub.settings.hub).host, server_id, access_token);
	await host.connect({ protocol: PI_ENV_LINK });
	return host;
}

/** Connects a host called `name` the way a Pi does it, approved by `owner`. It isn't linked yet. */
export async function connectHost(hub: TestHub, owner: Browser, name: string): Promise<ScriptedHost> {
	const secret = randomBytes(32).toString("base64url");
	const url = hub.settings.hub;
	const pi = new Browser(hub.port);
	const started = await pi.ask(`${url}/v1/pairings`, {
		...post({ name, secret_hash: hashOf(secret) }),
		headers: { "content-type": "application/json" },
	});
	const { code } = JSON.parse(started.body);
	const approved = await owner.ask(`${url}/api/pairings/approve`, post({ code }));
	if (approved.status !== 204) throw new Error(`approving answered ${approved.status}`);
	const mine = await pi.ask(`${url}/v1/pairings/mine`, { headers: { authorization: `Bearer ${secret}` } });
	return new ScriptedHost(hub.port, new URL(url).host, JSON.parse(mine.body).host, secret);
}

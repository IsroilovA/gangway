// What a Pi hears of its people's sign-ins at the hub: enough to end its own once those are over.

import type { SignInsTold } from "@gangway/protocol";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { freePort } from "../../../scripts/local/free-port.ts";
import { type LocalProvider, startProvider } from "../../../scripts/local/provider.ts";
import { Browser } from "./support/browser.ts";
import {
	addComputer,
	connectHost,
	ownerBrowser,
	post,
	providerEnv,
	signInAt,
	type TestHub,
	testHub,
} from "./support/hub.ts";
import { eventually, type ScriptedHost } from "./support/scripted-host.ts";

const BOB = "bob@example.com";
const ANN = "ann@example.com";

let hub: TestHub;
let provider: LocalProvider;
let owner: Browser;
let mac: ScriptedHost;

beforeAll(async () => {
	const port = await freePort();
	provider = await startProvider(`http://hub.localhost:${port}/api/auth/callback/one`, {
		bob: { sub: "1", email: BOB, email_verified: true },
	});
	hub = await testHub({
		HUB_URL: `http://hub.localhost:${port}`,
		LISTEN: `127.0.0.1:${port}`,
		SIGN_IN: "one",
		...providerEnv("one", provider.discoveryUrl),
	});
	owner = await ownerBrowser(hub);
	mac = await connectHost(hub, owner, "Mac");
	await mac.connect();
});
afterAll(async () => {
	await hub?.stop();
	provider?.stop();
});

const told = (host = mac) => host.heard.filter((each): each is SignInsTold => each.type === "sign_ins");
/** The next thing `mac` hears once `act` is done, as who has a sign-in, and how long ago the oldest began in minutes. */
const after = async (act: () => unknown) => {
	const { length } = told();
	await act();
	await eventually(() => told().length > length);
	const { owner, guests } = told().at(-1) as SignInsTold;
	const ago = (since: { ago?: number | undefined }) =>
		since.ago === undefined ? "none" : Math.round(since.ago / 60_000);
	return { owner: ago(owner), ...Object.fromEntries(guests.map((guest) => [guest.email, ago(guest)])) };
};
const bob = async () => {
	const browser = new Browser(hub.port);
	await signInAt(hub, browser, "one", "bob");
	return browser;
};
const signOut = (browser: Browser, path = "") => browser.ask(`${hub.settings.hub}/api/sign-out${path}`, post());

it("hears when it comes, when it names someone, and whenever a sign-in begins or ends", async () => {
	expect(await after(() => mac.connect())).toEqual({ owner: 0 });
	const alone = { by: "admission", id: "a".repeat(43) } as const;
	expect(await after(() => mac.report([BOB, ANN, alone]))).toEqual({ owner: 0, [BOB]: "none", [ANN]: "none" });
	let first = new Browser(hub.port);
	expect(
		await after(async () => {
			first = await bob();
		}),
	).toMatchObject({ [BOB]: 0, [ANN]: "none" });
	vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10 * 60_000 });
	try {
		// The oldest one counts, until that is over.
		let second = new Browser(hub.port);
		expect(
			await after(async () => {
				second = await bob();
			}),
		).toMatchObject({ owner: 10, [BOB]: 10 });
		expect(await after(() => signOut(first))).toMatchObject({ [BOB]: 0 });
		await bob();
		expect(await after(() => signOut(second, "/everywhere"))).toMatchObject({ owner: 10, [BOB]: "none" });
	} finally {
		vi.useRealTimers();
	}
});

it("hears when one ran out, and nothing while none did", async () => {
	await bob();
	const { length } = told();
	hub.tidy();
	await new Promise((resolve) => setTimeout(resolve, 200));
	expect(told()).toHaveLength(length);
	vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 3600_000 });
	try {
		expect(await after(() => hub.tidy())).toMatchObject({ owner: "none", [BOB]: "none" });
	} finally {
		vi.useRealTimers();
	}
	owner = await ownerBrowser(hub);
});

it("hears of its own guests alone, and a computer of nobody", async () => {
	const vps = await connectHost(hub, owner, "VPS");
	await vps.connect();
	await vps.report([ANN]);
	const computer = await addComputer(hub, owner);
	await signOut(await bob());
	await eventually(() => told(vps).at(-1)?.guests.length === 1);
	expect(told(vps).flatMap(({ guests }) => guests.map(({ email }) => email))).not.toContain(BOB);
	expect(told(computer)).toEqual([]);
	expect(computer.asMachine.filter(({ type }) => (type as string) === "sign_ins")).toEqual([]);
});

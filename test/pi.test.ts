// All of it, with a real temporary Pi and a real browser: what someone does with Gangway on their first day, and what
// their computers do to it. One story: each step goes on from the one before.

import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freePort } from "../scripts/local/free-port.ts";
import { type Stack, startStack } from "../scripts/local/stack.ts";
import { startApp, startBrowser } from "./support/browser.ts";
import { arrived, connectPi, signIn } from "./support/person.ts";

let stack: Stack;
let browser: Browser;
let files: string;
/** The owner at their own computer, and away from it: another browser, as on a phone. */
let home: Page;
let away: Page;
/** The second Pi, at its local address. */
let second: Page;
const VPS = () => stack.hub.replace("hub.", "vps.");
const PI = () => stack.hub.replace("hub.", "test-pi.");

beforeAll(async () => {
	stack = await startStack({ names: ["test", "test-two"], port: await freePort(), say: () => {} });
	browser = await startBrowser();
	home = await (await browser.newContext()).newPage();
	away = await (await browser.newContext({ acceptDownloads: true })).newPage();
	files = mkdtempSync(join(tmpdir(), "gangway-files-"));
});

afterAll(async () => {
	await browser?.close();
	await stack?.stop();
	if (files !== undefined) rmSync(files, { recursive: true, force: true });
});

/** Says `text` in the open session, and waits for the scripted model's answer. */
async function chat(page: Page, text: string): Promise<void> {
	await page.getByRole("textbox", { name: "Message" }).click();
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await page.getByText(`You said: ${text}`).waitFor({ timeout: 60_000 });
}

const online = () => home.locator('[data-gangway-link="online"]').waitFor({ timeout: 100_000 });
const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Connects a Pi at its local address in `page`, and gets to the hub to approve it with `away`. */
const connect = (page: Page, pi: number, name: string) =>
	connectPi(page, away, stack.pis[pi]?.link ?? "", { hub: stack.hub, name });

describe("a Pi", () => {
	it("is connected by its owner, who approves its code at the hub", async () => {
		await connect(home, 0, "Test Pi");
		await signIn(away);
		await away.getByRole("heading", { name: "Connect Test Pi?" }).waitFor();
		const code = (await home.locator("[data-gangway-code]").getAttribute("data-gangway-code")) ?? "";
		await away.getByText(code).waitFor();
		await away.getByRole("button", { name: "Connect" }).click();
		await online();
		await away.getByText("Online").waitFor();
	});

	it("opens without a second login, and answers in a chat", async () => {
		await away.getByRole("link", { name: /Test Pi/ }).click();
		await arrived(away, PI());
		await away.getByRole("button", { name: "Coding" }).click();
		await chat(away, "hello from away");
	});

	it("gives a terminal", async () => {
		await away.getByRole("button", { name: "Add a view" }).first().click();
		await away.getByRole("menuitem", { name: "Terminals" }).click();
		await away.getByRole("button", { name: "New terminal" }).first().click();
		// The shell's prompt: what is typed before it is lost.
		await away
			.getByText(/[$%#] *$/)
			.first()
			.waitFor();
		await away.getByRole("textbox", { name: "Terminal input" }).focus();
		await away.keyboard.type("echo it-is-$((40+2))");
		await away.keyboard.press("Enter");
		await away.getByText("it-is-42").first().waitFor();
	});

	it("takes and gives large files as they are", async () => {
		const bytes = randomBytes(120 * 1024 * 1024);
		const path = join(files, "large.bin");
		writeFileSync(path, bytes);
		await away.getByRole("button", { name: "Add a view" }).first().click();
		await away.getByRole("menuitem", { name: "Files" }).click();
		await away.locator("[data-files-upload-input]").setInputFiles(path);
		const save = away.locator("[aria-label^='Download']").first();
		// The list is drawn anew when the upload ends, and a press just then is lost.
		for (let tries = 0; tries < 60 && !(await save.isVisible()); tries++) {
			await away.getByRole("treeitem", { name: "large.bin" }).click({ timeout: 60_000 });
			await save.waitFor({ timeout: 1_000 }).catch(() => {});
		}
		const [saving] = await Promise.all([away.waitForEvent("download"), save.click()]);
		const saved = await saving.path();
		expect(hashOf(readFileSync(saved))).toBe(hashOf(bytes));
	});

	it("rule 5: takes nobody's word for who they are at its local address", async () => {
		const { port } = new URL(stack.pis[0]?.link ?? "");
		const ask = (headers: Record<string, string>) =>
			new Promise<number>((resolve, reject) => {
				const path = "/_pi-roam/sign-in/gangway/";
				const asked = request({ host: "127.0.0.1", port, path, headers }, (response) => {
					response.resume();
					resolve(response.statusCode ?? 0);
				});
				asked.on("error", reject);
				asked.end();
			});
		const forged = {
			"x-gangway-principal": JSON.stringify({ kind: "owner" }),
			"x-gangway-origin": PI(),
			"x-forwarded-host": new URL(PI()).host,
		};
		expect(await ask({})).toBe(403);
		expect(await ask(forged)).toBe(403);
		expect(await ask({ ...forged, "x-gangway-secret": "0".repeat(64) })).toBe(403);
	});
});

describe("several Pis", () => {
	it("a second one is connected, and the hub lists both", async () => {
		const list = await away.context().newPage();
		second = await (await browser.newContext()).newPage();
		const before = away;
		away = list;
		await connect(second, 1, "VPS");
		await list.getByRole("button", { name: "Connect" }).click();
		await list.locator('[data-status="online"]', { hasText: "VPS" }).waitFor();
		await list.locator('[data-status="online"]', { hasText: "Test Pi" }).waitFor();
		await list.close();
		away = before;
	});

	it("from one to the other in two taps on a phone, in a session, without another login", async () => {
		const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		const page = await phone.newPage();
		await page.goto(stack.hub);
		await signIn(page);
		await page.getByRole("link", { name: /Test Pi/ }).tap();
		await arrived(page, PI());
		// The session: its name leaves the least room.
		await page.goto(away.url());
		await page.getByRole("heading", { name: "hello from away" }).waitFor();
		await page.locator("[data-gangway-switcher]").tap();
		await page.locator('[data-gangway-pi="VPS"]').tap();
		await arrived(page, VPS());
		await page.getByRole("link", { name: /your settings/ }).waitFor();
		// And back, the same way.
		await page.locator("[data-gangway-switcher]").tap();
		await page.locator('[data-gangway-pi="Test Pi"]').tap();
		await arrived(page, PI());
		await page.locator("[data-gangway-switcher]").tap();
		await page.locator("[data-gangway-to-hub]").tap();
		await page.getByRole("heading", { name: "Your Pis" }).waitFor();
		await phone.close();
	});

	it("a renamed one has its new name at its next look, and its old address", async () => {
		const list = await away.context().newPage();
		await list.goto(stack.hub);
		await list.getByRole("button", { name: "More for VPS" }).click();
		await list.getByRole("button", { name: "Rename" }).click();
		await list.getByRole("textbox", { name: "Name" }).fill("Server");
		await list.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
		await list.getByRole("link", { name: /Server/ }).waitFor();
		await list.close();
		await away.locator("[data-gangway-switcher]").click();
		expect(await away.locator('[data-gangway-pi="Server"]').getAttribute("href")).toBe(VPS());
		await away.keyboard.press("Escape");
	});

	it("at a Pi's local address there is only the way to the hub", async () => {
		await second.locator(`[data-gangway-to-hub][href="${stack.hub}"]`).waitFor();
		expect(await second.locator("[data-gangway-switcher]").count()).toBe(0);
	});
});

describe("the hub on a phone's home screen", () => {
	let app: Page;
	const pi = () => app.frameLocator("iframe");
	/** Waits until the app shows the Pi at `address`, and is still the app. */
	const shows = async (address: string) => {
		await expect.poll(() => app.frames()[1]?.url(), { timeout: 30_000 }).toMatch(new RegExp(`^${address}/(?!_)`));
		await pi().locator("[data-gangway-switcher]").waitFor();
		expect(app.url()).toBe(`${stack.hub}/app`);
	};
	const last = () => app.evaluate(() => JSON.parse(localStorage.getItem("last") ?? "{}").url);
	const pick = async (name: string) => {
		await pi().locator("[data-gangway-switcher]").tap();
		await pi().locator(`[data-gangway-pi="${name}"]`).tap();
	};

	beforeAll(async () => {
		app = await startApp(`${stack.hub}/app`);
	});
	afterAll(async () => {
		await app?.context().close();
	});

	it("shows the list where nothing was open yet, and a Pi inside the app", async () => {
		await signIn(app);
		await app.waitForURL(`${stack.hub}/`);
		expect(await app.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(true);
		await app.getByRole("link", { name: /Test Pi/ }).tap();
		await shows(PI());
	});

	it("is left neither by switching nor by going back", async () => {
		await pick("Server");
		await shows(VPS());
		await app.evaluate(() => history.back());
		await shows(PI());
	});

	it("comes back to the page that was open, and has the clipboard at every Pi", async () => {
		await pick("Server");
		await shows(VPS());
		await pick("Test Pi");
		await shows(PI());
		await pi().getByRole("button", { name: "Coding" }).tap();
		await pi().getByRole("textbox", { name: "Message" }).waitFor();
		const { pathname, search } = new URL(away.url());
		await app.frames()[1]?.evaluate((to) => location.assign(to), pathname + search);
		await pi().getByRole("heading", { name: "hello from away" }).waitFor();
		await expect.poll(last).toBe(away.url());
		await app.goto(`${stack.hub}/app`);
		await shows(PI());
		await pi().getByRole("heading", { name: "hello from away" }).waitFor();
		await pick("Server");
		await shows(VPS());
		const copied = await app.frames()[1]?.evaluate(() => navigator.clipboard.writeText("x").then(() => "copied"));
		expect(copied).toBe("copied");
		await pick("Test Pi");
		await shows(PI());
	});

	it("leaves Pi's message field above the keyboard", async () => {
		await pi().getByRole("button", { name: "Coding" }).tap();
		await app.setViewportSize({ width: 390, height: 480 });
		const field = pi().getByRole("textbox", { name: "Message" });
		await expect.poll(() => app.frames()[1]?.evaluate(() => innerHeight)).toBe(480);
		const box = await field.boundingBox();
		expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(480);
		await app.setViewportSize({ width: 390, height: 844 });
	});

	it("is as dark as the Pi in it all around, from the start", async () => {
		const theme = async (from: string, to: string) => {
			await pi()
				.getByRole("button", { name: new RegExp(`Theme.*${from}`) })
				.tap();
			await pi().getByText(to, { exact: true }).last().tap();
		};
		const around = () =>
			app.evaluate(() => [
				getComputedStyle(document.body).backgroundColor,
				...[...document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")].map(({ content }) => content),
			]);
		const dark = ["rgb(27, 27, 27)", "#1b1b1b", "#1b1b1b"];
		await app.frames()[1]?.evaluate(() => location.assign("/?modal=pi.chrome.me/preferences"));
		await theme("System", "Dark");
		await expect.poll(around).toEqual(dark);
		// Before the Pi says anything.
		const held = await app.context().newPage();
		await held.route(`${PI()}/**`, () => {});
		await held.goto(`${stack.hub}/app`);
		await expect
			.poll(() => held.evaluate(() => getComputedStyle(document.body).backgroundColor))
			.toBe("rgb(27, 27, 27)");
		await held.close();
		await theme("Dark", "System");
		await expect.poll(around).toEqual(["rgb(252, 252, 252)", "#fcfcfc", "#1b1b1b"]);
	});

	it("takes the word of a Pi's page in its frame alone", async () => {
		const before = await last();
		await app.evaluate(
			async ({ pi, hub }) => {
				const own = document.querySelector("iframe")?.contentWindow ?? null;
				const data = { channel: "pi-host", message: { version: 1, kind: "route", key: "/w/planted" } };
				for (const [source, origin] of [
					[own, "https://evil.example"],
					[own, hub],
					[own, "null"],
					[window, pi],
					[null, pi],
				] as const)
					dispatchEvent(new MessageEvent("message", { source, origin, data }));
				// Whoever isn't known is looked up at the hub.
				await new Promise((resolve) => setTimeout(resolve, 500));
			},
			{ pi: PI(), hub: stack.hub },
		);
		expect(await last()).toBe(before);
		// The same words count from where they should come.
		await app.evaluate((origin) => {
			const source = document.querySelector("iframe")?.contentWindow ?? null;
			const data = { channel: "pi-host", message: { version: 1, kind: "route", key: "/w/meant" } };
			dispatchEvent(new MessageEvent("message", { source, origin, data }));
		}, PI());
		await expect.poll(last).toBe(`${PI()}/w/meant`);
	});

	/** Whoever signs in begins with the list: nothing tells them where someone was before. */
	const signInAgain = async () => {
		await signIn(app);
		await app.waitForURL(`${stack.hub}/`);
		await app.getByRole("link", { name: /Test Pi/ }).tap();
		await shows(PI());
	};

	it("leads to the hub's own page on top, and signs out there", async () => {
		await app.goto(`${stack.hub}/app?${new URLSearchParams({ show: PI() })}`);
		await shows(PI());
		await pi().locator("[data-gangway-switcher]").tap();
		await pi().locator("[data-gangway-to-hub]").tap();
		await app.waitForURL(`${stack.hub}/`);
		await app.getByRole("button", { name: "owner@example.com" }).tap();
		await app.getByRole("button", { name: "Sign out", exact: true }).tap();
		await app.waitForURL(`${stack.hub}/sign-in`);
		await app.goto(`${stack.hub}/app`);
		await signInAgain();
	});

	it("asks on top to sign in when that ended elsewhere", async () => {
		const elsewhere = await app.context().newPage();
		await elsewhere.goto(stack.hub);
		await elsewhere.evaluate(() => fetch("/api/sign-out", { method: "POST" }));
		await elsewhere.close();
		await app.waitForURL(`${stack.hub}/sign-in?next=%2Fapp`);
		expect(app.frames().length).toBe(1);
		await signInAgain();
	});

	it("shows inside why a Pi doesn't open, with a way to the others, and the Pi once it is back", async () => {
		stack.pis[1]?.run("stop");
		await pick("Server");
		await pi().getByText("Server is offline").waitFor({ timeout: 60_000 });
		expect(app.url()).toBe(`${stack.hub}/app`);
		await pi().getByRole("link", { name: "Your Pis" }).tap();
		await app.waitForURL(`${stack.hub}/`);
		await app.getByRole("link", { name: /Server/ }).tap();
		await pi().getByText("Server is offline").waitFor({ timeout: 60_000 });
		stack.pis[1]?.run("start");
		await shows(VPS());
	});
});

describe("a page an agent publishes", () => {
	let session: Page;
	/** Someone who has the link and nothing else. */
	let stranger: Page;
	let address: string;
	let list: Page;

	/** Asks the agent for something about a page, and waits until it says that it is done. */
	const ask = async (text: string): Promise<string> => {
		const done = session.getByText(/^Done: /);
		const before = await done.count();
		await session.getByRole("textbox", { name: "Message" }).click();
		await session.keyboard.type(text);
		await session.keyboard.press("Enter");
		await expect.poll(() => done.count(), { timeout: 60_000 }).toBeGreaterThan(before);
		await expect.poll(() => done.last().innerText(), { timeout: 10_000 }).toMatch(/http:\S+/);
		return done.last().innerText();
	};
	const isGone = () => stranger.getByText("No page here").waitFor();

	beforeAll(async () => {
		session = await away.context().newPage();
		await session.goto(`${PI()}/?app=pi.coding.app`);
		await session.getByRole("button", { name: "New", exact: true }).click();
		stranger = await (await browser.newContext({ acceptDownloads: true })).newPage();
		list = await away.context().newPage();
	});
	afterAll(async () => {
		await session?.close();
		await list?.close();
	});

	it("opens without a sign-in when it was asked to be public, with its image, second page and file", async () => {
		const said = await ask("publish a public page");
		address = /http:\/\/[0-9a-f]{32}\.gangway\.localhost:\d+/.exec(said)?.[0] ?? said;
		await stranger.goto(address);
		await stranger.getByText("First edition").waitFor();
		expect(await stranger.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(
			0,
		);
		expect(await stranger.locator("body").getAttribute("data-ran")).toBe("yes");
		const [saving] = await Promise.all([
			stranger.waitForEvent("download"),
			stranger.getByRole("link", { name: "The plan" }).click(),
		]);
		expect(readFileSync(await saving.path(), "utf8")).toContain("Sunday,Swim");
		await stranger.getByRole("link", { name: "on its own page" }).click();
		await stranger.getByRole("heading", { name: "Packing" }).waitFor();
		await stranger.getByRole("link", { name: "Back" }).click();
		await stranger.getByText("First edition").waitFor();
		expect(await stranger.context().cookies()).toEqual([]);
	});

	it("changes behind the same link when it is published again", async () => {
		expect(await ask("publish it again")).toContain(address);
		await stranger.reload();
		await stranger.getByText("Second edition").waitFor();
	});

	it("moves to a name it is given: the old link stops", async () => {
		address = stack.hub.replace("hub.", "sea-trip.");
		expect(await ask("publish it again as sea-trip")).toContain(address);
		await stranger.reload();
		await isGone();
		await stranger.goto(address);
		await stranger.getByText("Second edition").waitFor();
	});

	it("is seen to be public at the hub, made private there at once, and then the owner's alone", async () => {
		await list.goto(stack.hub);
		await list.getByRole("link", { name: "Pages", exact: true }).click();
		const isPublic = list.getByRole("switch", { name: /A trip to the sea/ });
		await expect.poll(() => isPublic.getAttribute("aria-checked")).toBe("true");
		await isPublic.click();
		await expect.poll(() => isPublic.getAttribute("aria-checked")).toBe("false");
		await stranger.reload();
		await stranger.locator("input[name=login]").waitFor();
		const [mine] = await Promise.all([
			list.waitForEvent("popup"),
			list.getByRole("link", { name: /A trip to the sea/ }).click(),
		]);
		await mine.getByText("Second edition").waitFor();
		await mine.close();
		await isPublic.click();
		await expect.poll(() => isPublic.getAttribute("aria-checked")).toBe("true");
		await stranger.goto(address);
		await stranger.getByText("Second edition").waitFor();
	});

	it("is gone once it is deleted: by the agent, or at the hub", async () => {
		await ask("delete the page");
		await stranger.reload();
		// Nobody has that name now, which a stranger isn't told.
		await stranger.locator("input[name=login]").waitFor();
		await list.getByText("No pages yet").waitFor();

		const said = await ask("publish a public page");
		await stranger.goto(/http:\/\/[0-9a-f]{32}\.gangway\.localhost:\d+/.exec(said)?.[0] ?? said);
		await stranger.getByText("First edition").waitFor();
		// It would show by itself, seconds later.
		await list.reload();
		await list.getByRole("button", { name: "More for A trip to the sea" }).click();
		await list.getByRole("button", { name: "Delete" }).click();
		await list.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
		await list.getByText("No pages yet").waitFor();
		await stranger.reload();
		await isGone();
	});
});

describe("it comes back by itself, with the open page,", () => {
	it("after the hub restarts", async () => {
		await stack.stopHub();
		await home.locator('[data-gangway-link="offline"]').waitFor();
		await stack.startHub();
		await online();
		await chat(away, "after the hub");
	});

	it("after the Pi restarts", async () => {
		stack.pis[0]?.run("restart");
		await online();
		await chat(away, "after the Pi");
	});
});

/** A link to the open session in `page`, for one person, as Pi's Share makes it. */
async function makeLink(page: Page): Promise<string> {
	await page.locator("[data-coding-here]").click();
	await page.locator("[data-things-invite-open]").click();
	await page.locator("[data-things-invite-options]").click();
	await page.getByRole("combobox", { name: "Uses" }).click();
	await page.getByRole("option", { name: "One use" }).click();
	await page.locator("[data-things-invite-go]").click();
	const link = await page.locator("[data-things-invite-url]").inputValue();
	await page.reload();
	await page.locator("[data-coding-here]").waitFor();
	return link;
}

describe("a guest by one of Pi's invite links", () => {
	/** One person with two browsers that share nothing: at a desk, and with a phone. */
	let desk: Page;
	let phone: Page;
	const email = "guest@example.com";
	/** The open page says so by itself. */
	const isOut = (page: Page) => page.getByText("Nothing here").waitFor({ timeout: 5_000 });
	const session = (page: Page) => page.getByRole("link", { name: "hello from away" });
	const says = async (page: Page, text: string) => {
		await page.getByRole("textbox", { name: "Message" }).click();
		await page.keyboard.type(text);
		await page.keyboard.press("Enter");
	};
	const seesChat = (page: Page) => page.getByText("You said: hello from away").first().waitFor();
	const join = async (page: Page, name: string) => {
		await page.getByRole("textbox", { name: "Your name" }).fill(name);
		await page.getByRole("button", { name: "Join" }).click();
	};

	beforeAll(async () => {
		desk = await (await browser.newContext()).newPage();
		phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
	});

	it("follows it, signs in, gives their name, and is in; on another device they are the same person", async () => {
		// Another session, which stays the owner's.
		const other = await away.context().newPage();
		await other.goto(`${PI()}/?app=pi.coding.app`);
		await other.getByRole("button", { name: "New", exact: true }).click();
		await chat(other, "only mine");
		await other.close();
		// Made at this computer, where the page is at another address than the link's.
		const local = await home.context().newPage();
		await local.goto(new URL(new URL(away.url()).pathname, home.url()).href);
		const link = await makeLink(local);
		await local.close();
		expect(link).toMatch(new RegExp(`^${PI()}/_pi-roam/invite/`));

		await desk.goto(link);
		await signIn(desk, "guest");
		await join(desk, "Bob");
		await seesChat(desk);
		await phone.goto(stack.hub);
		await signIn(phone, "guest");
		await phone.getByRole("link", { name: /Test Pi/ }).click();
		await arrived(phone, PI());
		await phone.goto(`${PI()}/?app=pi.coding.app`);
		await seesChat(phone);
		await says(desk, "hi from the desk");
		await phone.getByText("hi from the desk").waitFor();
		await away.getByText("hi from the desk").waitFor();
		await session(desk).waitFor();
		expect(await desk.getByText("only mine").count()).toBe(0);
		await home.locator(`[data-gangway-guest="${email}"]`).getByText("Bob").waitFor();

		// It was for one.
		const stranger = await (await browser.newContext()).newPage();
		await stranger.goto(link);
		await signIn(stranger, "stranger");
		await stranger.getByText("This link is used up").waitFor();
		await stranger.goto(stack.hub);
		await stranger.getByText("No Pi is shared with this email yet.").waitFor();
		await stranger.goto(PI());
		await stranger.getByText("Nothing here").waitFor();
		await stranger.close();
	});

	it("is the same person in the hub's app, where a link opens too, and a stranger sees no frame", async () => {
		const app = await startApp(`${stack.hub}/app`);
		await signIn(app, "guest");
		await app.getByRole("link", { name: /Test Pi/ }).tap();
		const pi = app.frameLocator("iframe");
		await pi.locator("[data-gangway-switcher]").waitFor();
		await app.frames()[1]?.evaluate(() => location.assign("/?app=pi.coding.app"));
		await pi.getByText("hi from the desk").waitFor();
		await app.frames()[1]?.evaluate(() => location.assign("/_pi-roam/invite/some.secret"));
		await pi.getByText("This link is used up").waitFor();
		await app.context().close();

		const other = await startApp(`${stack.hub}/app`);
		await signIn(other, "stranger");
		await other.getByText("No Pi is shared with this email yet.").waitFor();
		expect(other.frames().length).toBe(1);
		await other.context().close();
	});

	it("has nothing of the owner's: not at the hub, and not in Pi", async () => {
		const list = await desk.context().newPage();
		await list.goto(stack.hub);
		await list.getByRole("link", { name: /Test Pi/ }).waitFor();
		await list.getByText(email).waitFor();
		expect(await list.getByRole("button").allTextContents()).toEqual([email]);
		expect(await list.getByText("Connect a Pi").count()).toBe(0);
		const asked = await list.evaluate(async () => {
			const [pi] = await (await fetch("/api/pis")).json();
			const body = JSON.stringify({ code: "BBBB-BBBB" });
			const json = { "content-type": "application/json" };
			return Promise.all([
				fetch(`/api/hosts/${pi.id}`, { method: "DELETE" }).then(({ status }) => status),
				fetch("/api/pairings/approve", { method: "POST", headers: json, body }).then(({ status }) => status),
			]);
		});
		expect(asked).toEqual([403, 403]);
		await list.close();
		expect(await desk.getByRole("button", { name: "Settings", exact: true }).count()).toBe(0);
		await desk.locator("[data-gangway-switcher]").click();
		await desk.locator("[data-gangway-pi]").first().waitFor();
		const named = desk.locator("[data-gangway-pi]");
		expect(await named.evaluateAll((all) => all.map((one) => one.getAttribute("data-gangway-pi")))).toEqual([
			"Test Pi",
		]);
		await desk.keyboard.press("Escape");
	});

	it("is out at once with their last role, and in again as themself with another link", async () => {
		await away.locator("[data-coding-here]").click();
		await away.getByRole("dialog").getByRole("button", { name: "Bob" }).click();
		await away.getByText("Remove from here").click();
		await Promise.all([isOut(desk), isOut(phone)]);
		await home.locator(`[data-gangway-guest="${email}"]`).waitFor({ state: "detached" });
		await away.keyboard.press("Escape");
		await away.reload();
		// Nobody asks for a name: Pi knows them.
		await desk.goto(await makeLink(away));
		await seesChat(desk);
		await phone.goto(`${PI()}/?app=pi.coding.app`);
		await seesChat(phone);
	});

	it("is out at once on both devices when they are removed, and for good", async () => {
		await home.getByRole("button", { name: "Remove Bob" }).click();
		await home.locator("[data-gangway-remove-confirm]").getByRole("button", { name: "Remove" }).click();
		await Promise.all([isOut(desk), isOut(phone)]);
		await home.locator(`[data-gangway-guest="${email}"]`).waitFor({ state: "detached" });
		await desk.goto(PI());
		await isOut(desk);
	});
});

describe("a guest without an email", () => {
	let guest: Page;
	const row = () => home.locator('[data-gangway-guest="No email"]');
	const isOut = () => guest.getByText("You no longer have access").waitFor({ timeout: 5_000 });
	/** Opens a new link in a browser that knows nothing, on a phone, and is in. */
	const join = async (name: string) => {
		const link = await makeLink(away);
		guest = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
		await guest.goto(link);
		await guest.getByRole("heading", { name: "Join this Pi" }).waitFor();
		await guest.getByRole("link", { name: "Continue", exact: true }).click();
		await guest.getByRole("textbox", { name: "Your name" }).fill(name);
		await guest.getByRole("button", { name: "Join" }).click();
		await guest.getByText("You said: hello from away").first().waitFor();
		return link;
	};
	afterAll(async () => {
		await guest?.context().close();
	});

	it("chooses so at the link, gives their name, and is in with that browser, also when they come back", async () => {
		const link = await join("Gus");
		await row().getByText("Gus").waitFor();
		await guest.goto(PI());
		await guest.getByRole("link", { name: /your settings/ }).waitFor();
		// Pi's own sign-in is lost before the cookie is.
		await guest.evaluate(() => localStorage.clear());
		await guest.goto(`${PI()}/?app=pi.coding.app`);
		await guest.getByText("You said: hello from away").first().waitFor();
		expect(await guest.locator("[data-gangway-switcher], [data-gangway-to-hub]").count()).toBe(0);
		// It was for one.
		const late = await (await browser.newContext()).newPage();
		await late.goto(link);
		await late.getByRole("link", { name: "Continue", exact: true }).click();
		await late.getByText("This link is used up").waitFor();
		await late.context().close();
	});

	it("is out at once when they are removed", async () => {
		await home.getByRole("button", { name: "Remove Gus" }).click();
		await home.locator("[data-gangway-remove-confirm]").getByRole("button", { name: "Remove" }).click();
		await isOut();
		await row().waitFor({ state: "detached" });
	});

	it("is told before they sign out that it is final, and after", async () => {
		await guest.context().close();
		await join("Hal");
		await guest.goto(`${PI()}/?modal=pi.chrome.me/profile`);
		await guest.getByText("If you sign out, you need a new link to come back.").waitFor();
		await guest.goto(`${PI()}/?modal=pi.chrome.me`);
		await guest.locator("[data-me-sign-out]").click();
		await guest.getByText("To come back, ask for a new link.").waitFor();
		await row().waitFor({ state: "detached" });
	});
});

describe("rule 6: what is open closes", () => {
	/** That the open page is out, and asks to sign in. */
	const isOut = (page: Page) => page.waitForURL(`${stack.hub}/sign-in**`, { timeout: 30_000 });

	it("when its owner signs out in Pi: there, at the hub, and for good", async () => {
		await away.getByRole("link", { name: /your settings/ }).click();
		await away.getByRole("button", { name: "Sign out", exact: true }).click();
		await isOut(away);
		// Pi's page may load itself again on its way out. Neither way leads back in.
		await away.goto(stack.hub);
		await isOut(away);
		await away.goto(PI());
		await isOut(away);
		await signIn(away);
		await arrived(away, PI());
	});

	it("when its owner signs out at the hub", async () => {
		const list = await away.context().newPage();
		await list.goto(stack.hub);
		await list.getByRole("button", { name: "owner@example.com" }).click();
		await list.getByRole("button", { name: "Sign out", exact: true }).click();
		await isOut(away);
		await list.close();
	});

	it("when the Pi is removed", async () => {
		await signIn(away);
		await arrived(away, PI());
		await away
			.getByRole("button", { name: "Coding" })
			.or(away.getByRole("textbox", { name: "Message" }))
			.first()
			.click();
		await chat(away, "still here");
		const list = await away.context().newPage();
		await list.goto(stack.hub);
		await list.getByRole("button", { name: "More for Test Pi" }).click();
		await list.getByRole("button", { name: "Remove" }).click();
		await list.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await list.getByRole("link", { name: /Test Pi/ }).waitFor({ state: "detached" });
		await home.locator('[data-gangway-link="unknown"]').waitFor();
		await away.getByText("Nothing here").waitFor();
	});

	it("and it can be disconnected here, and connected anew", async () => {
		await home.locator("[data-gangway-disconnect]").click();
		await home.locator("[data-gangway-disconnect-confirm]").getByRole("button", { name: "Disconnect" }).click();
		await home.locator("[data-gangway-connect]").waitFor();
	});
});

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
import { startBrowser } from "./support/browser.ts";
import { arrived, connectPi, prove, signIn } from "./support/person.ts";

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
		address = /http:\/\/page--\w+\.localhost:\d+/.exec(said)?.[0] ?? said;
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
		await isGone();
		await list.getByText("No pages yet").waitFor();

		const said = await ask("publish a public page");
		await stranger.goto(/http:\/\/page--\w+\.localhost:\d+/.exec(said)?.[0] ?? said);
		await stranger.getByText("First edition").waitFor();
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

describe("a guest by email", () => {
	/** One person with two browsers that share nothing: at a desk, and with a phone. */
	let desk: Page;
	let phone: Page;
	const email = "guest@example.com";
	const isOut = (page: Page) => page.waitForURL(`${stack.hub}/sign-in**`, { timeout: 5_000 });
	const session = (page: Page) => page.getByRole("link", { name: "hello from away" });
	const says = async (page: Page, text: string) => {
		await page.getByRole("textbox", { name: "Message" }).click();
		await page.keyboard.type(text);
		await page.keyboard.press("Enter");
	};
	const openShare = async () => {
		await away.locator("[data-coding-here]").click();
		await away.locator("[data-gangway-share-email]").waitFor();
	};
	const closeShare = () => away.keyboard.press("Escape");
	const share = async () => {
		await openShare();
		await away.locator("[data-gangway-share-email]").fill(email);
		await away.locator("[data-gangway-share-add]").click();
		await away.getByRole("dialog").getByRole("button", { name: email }).waitFor();
		await closeShare();
	};
	const comeIn = async (page: Page) => {
		await page.goto(stack.hub);
		await signIn(page, "guest");
		await page.getByRole("link", { name: /Test Pi/ }).click();
		await arrived(page, PI());
		await page.goto(`${PI()}/?app=pi.coding.app`);
	};

	beforeAll(async () => {
		desk = await (await browser.newContext()).newPage();
		phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
	});

	it("gets a role in Share, and finds what was shared on both devices, as one person", async () => {
		// Another session, which stays the owner's.
		const other = await away.context().newPage();
		await other.goto(`${PI()}/?app=pi.coding.app`);
		await other.getByRole("button", { name: "New", exact: true }).click();
		await chat(other, "only mine");
		await other.close();
		await share();
		for (const page of [desk, phone]) {
			await comeIn(page);
			await page.getByText("You said: hello from away").first().waitFor();
		}
		await says(desk, "hi from the desk");
		await phone.getByText("hi from the desk").waitFor();
		await away.getByText("hi from the desk").waitFor();
		await session(desk).waitFor();
		expect(await desk.getByText("only mine").count()).toBe(0);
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

	it("is out at once with their last role, and not let in for still being on the list", async () => {
		await openShare();
		await away.getByRole("dialog").getByRole("button", { name: email }).click();
		await away.getByText("Remove from here").click();
		await Promise.all([isOut(desk), isOut(phone)]);
		await home.locator(`[data-gangway-guest="${email}"]`).getByText("No role").waitFor();
		await prove(desk, "guest");
		await desk.getByText("This email has no access here").waitFor();
		await away.keyboard.press("Escape");
		await away.reload();
	});

	it("is out at once on both devices when their email is removed, and for good", async () => {
		await share();
		for (const page of [desk, phone]) {
			await comeIn(page);
			await page.getByText("You said: hello from away").first().waitFor();
		}
		await home.getByRole("button", { name: `Remove ${email}` }).click();
		await home.locator("[data-gangway-remove-confirm]").getByRole("button", { name: "Remove" }).click();
		await Promise.all([isOut(desk), isOut(phone)]);
		await home.locator(`[data-gangway-guest="${email}"]`).waitFor({ state: "detached" });
		await desk.goto(PI());
		await isOut(desk);
		await prove(desk, "guest");
		await desk.getByText("This email has no access here").waitFor();
	});

	it("is told to ask for their email to be added when they come by one of Pi's invite links", async () => {
		await phone.goto(`${PI()}/_pi-roam/invite/#some.secret`);
		await phone.getByText("Invite links don't work here").waitFor();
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

// A computer of the owner's, with a real temporary Pi, a real pi-env and a real browser. One story, as in `pi.test.ts`.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { freePort } from "../scripts/local/free-port.ts";
import { addMachine, type LocalMachine } from "../scripts/local/machine.ts";
import { type Stack, startStack } from "../scripts/local/stack.ts";
import { startBrowser } from "./support/browser.ts";
import { arrived, connectPi, signIn } from "./support/person.ts";

let stack: Stack;
let browser: Browser;
/** The owner at the Pi's local address, at the hub, and at the Pi through the hub. */
let home: Page;
let list: Page;
let away: Page;
let machine: LocalMachine;
let command: string;
/** The version tried by hand too. */
const COMPUTER_USE = "git:github.com/badlogic/pi-roam-computer-use@d4c3ba3c25ff8dd1acafc8a7fb3418f6d212bd98";
const PI = () => stack.hub.replace("hub.", "test-pi.");

beforeAll(async () => {
	stack = await startStack({ names: ["machines"], port: await freePort(), say: () => {} });
	browser = await startBrowser();
	home = await (await browser.newContext()).newPage();
	list = await (await browser.newContext()).newPage();
	await connectPi(home, list, stack.pis[0]?.link ?? "", { hub: stack.hub, name: "Test Pi" });
	await signIn(list);
	await list.getByRole("button", { name: "Connect" }).click();
	// The hub's page goes on to the list by itself.
	await list.locator('[data-status="online"]').waitFor({ timeout: 60_000 });
});

afterAll(async () => {
	await browser?.close();
	await machine?.stop();
	await stack?.stop();
});

/** Has the agent in the session on `page` do something, and answers what it says came of it. */
const ask = async (text: string, page = away): Promise<string> => {
	const done = page.getByText(/^Done: ./);
	const before = await done.count();
	await page.getByRole("textbox", { name: "Message" }).click();
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await expect.poll(() => done.count(), { timeout: 60_000 }).toBeGreaterThan(before);
	// It writes slowly: until it says no more.
	for (let said = ""; ; ) {
		const now = await done.last().innerText();
		if (now === said) return said.replace("Done: ", "");
		said = now;
		await page.waitForTimeout(500);
	}
};

const row = (name: string) => list.locator(".row", { hasText: name });

describe("a computer", () => {
	it("is added with the command the hub shows, once", async () => {
		await list.getByRole("link", { name: "Computers" }).click();
		await list.getByRole("button", { name: "Add a computer" }).click();
		command = await list.getByText("GANGWAY_CODE=").innerText();
		machine = await addMachine(command);
		await row("").first().getByText("Online").waitFor();
		await expect(addMachine(command)).rejects.toThrow("invalid_grant");
		await list.getByRole("button", { name: /^More for/ }).click();
		await list.getByRole("button", { name: "Rename" }).click();
		await list.getByRole("textbox", { name: "Name" }).fill("Workshop");
		await list.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
		await row("Workshop").waitFor();
	});

	it("is where a session works, chosen in Pi as any other machine", async () => {
		away = await list.context().newPage();
		await away.goto(PI());
		await arrived(away, PI());
		await away.getByRole("button", { name: "Coding" }).click();
		await away.getByText("without a project").click();
		await away.getByRole("option", { name: "New project…" }).click();
		await away.getByRole("button", { name: "Choose", exact: true }).click();
		await away.getByRole("option", { name: "Workshop" }).click();
		await away.getByText("Folder on Workshop").first().waitFor();
		await away.getByRole("option", { name: /^Home/ }).click();
		await away.getByRole("button", { name: "Make", exact: true }).click();
		writeFileSync(join(machine.home, "note.txt"), "written on the computer itself");
		expect(await ask("run: cat note.txt; pwd")).toContain(`written on the computer itself${machine.home}`);
		await ask("run: echo from the agent > answer.txt; echo written");
		expect(readFileSync(join(machine.home, "answer.txt"), "utf8")).toBe("from the agent\n");
	});

	it("gives a terminal and its files", async () => {
		await away.getByRole("button", { name: "Add a view" }).first().click();
		await away.getByRole("menuitem", { name: "Terminals" }).click();
		await away.getByRole("button", { name: "New terminal" }).first().click();
		await away
			.getByText(/[$%#] *$/)
			.first()
			.waitFor();
		await away.getByRole("textbox", { name: "Terminal input" }).focus();
		await away.keyboard.type("echo $((40+2)) > typed.txt; cat typed.txt answer.txt");
		await away.keyboard.press("Enter");
		await away.getByText("from the agent").first().waitFor();
		expect(readFileSync(join(machine.home, "typed.txt"), "utf8")).toBe("42\n");
		await away.getByRole("button", { name: "Add a view" }).first().click();
		await away.getByRole("menuitem", { name: "Files" }).click();
		await away.getByRole("treeitem", { name: "note.txt" }).waitFor();
	});

	it("goes on after the hub was away, and after the computer was", async () => {
		await stack.stopHub();
		await stack.startHub();
		await row("Workshop").getByText("Online").waitFor();
		await home.locator('[data-gangway-link="online"]').waitFor();
		expect(await ask("run: echo after the hub $((1+1))")).toBe("after the hub 2");
		await machine.stop();
		await row("Workshop").getByText("Offline").waitFor();
		machine.start();
		await row("Workshop").getByText("Online").waitFor();
		expect(await ask("run: echo after the computer $((1+2))")).toBe("after the computer 3");
	});
});

describe("a dev server", () => {
	/** A program on this computer, which is the machine's too. It answers what it was asked with. */
	let server: Server;
	let port: number;
	const LARGE = 20 * 1024 * 1024;

	beforeAll(async () => {
		server = createServer((request, response) => {
			if (request.url === "/away")
				return void response.writeHead(302, { location: `http://localhost:${port}/` }).end();
			// All of it first: a browser reads no answer while it still sends.
			if (request.url === "/back") return void buffer(request).then((bytes) => response.end(bytes));
			response.setHeader("set-cookie", ["mine=1; Domain=gangway.localhost", "__Host-visit=planted; Path=/; Secure"]);
			response.setHeader("content-type", "text/html");
			response.end(`<!doctype html><h1>dev server</h1><pre>${JSON.stringify(request.headers)}</pre>`);
		});
		const sockets = new WebSocketServer({ server });
		sockets.on("connection", (socket, { headers }) => {
			socket.send(`hello ${headers.origin}`);
		});
		// As many dev servers do: `localhost` alone, which may be the IPv6 one.
		await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
		port = (server.address() as AddressInfo).port;
	});
	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	/** Opens it as its owner, and sees that all of it works there. */
	const works = async (address: string): Promise<Page> => {
		const page = await list.context().newPage();
		await page.goto(`${address}/away`);
		await page.getByText("dev server").waitFor();
		expect(page.url()).toBe(`${address}/`);
		await page.reload();
		const seen = JSON.parse(await page.locator("pre").innerText());
		expect(seen).toMatchObject({
			host: `localhost:${port}`,
			cookie: "mine=1",
			"x-forwarded-host": new URL(address).host,
		});
		const said = await page.evaluate(
			(url) =>
				new Promise((resolve) => {
					const socket = new WebSocket(url);
					socket.onmessage = ({ data }) => resolve(data);
					socket.onerror = () => resolve("no");
				}),
			address.replace("http", "ws"),
		);
		expect(said).toBe(`hello http://localhost:${port}`);
		// More than any window, both ways.
		const back = await page.evaluate(async (size) => {
			const answer = await fetch("/back", { method: "POST", body: new Uint8Array(size) });
			return (await answer.arrayBuffer()).byteLength;
		}, LARGE);
		expect(back).toBe(LARGE);
		return page;
	};
	const isShut = async (address: string) => {
		const stranger = await (await browser.newContext()).newPage();
		await stranger.goto(address);
		await stranger.locator("input[name=login]").waitFor();
		await stranger.context().close();
	};

	it("on the computer opens at an address of its own, for its owner alone", async () => {
		const address = await ask(`open port ${port}`);
		expect(address).toMatch(/^http:\/\/fwd--[a-z0-9-]+--[a-z0-9]+\.gangway\.localhost:\d+$/);
		await works(address);
		await isShut(address);
	});

	it("on the Pi's own computer does too, and has no address once it is closed", async () => {
		const page = await list.context().newPage();
		await page.goto(`${PI()}/?app=pi.coding.app`);
		await page.getByRole("button", { name: "New", exact: true }).click();
		const address = await ask(`open port ${port}`, page);
		expect(address).toMatch(/^http:\/\/fwd--test-pi--[a-z0-9]+\.gangway\.localhost:\d+$/);
		const opened = await works(address);
		await isShut(address);
		expect(await ask(`close port ${port}`, page)).toContain("closed");
		await opened.reload();
		await opened.getByText("has no address any more").waitFor();
	});
});

// It downloads the plugin and its driver from GitHub. What the driver sees is macOS's to allow, for whoever runs this.
describe.runIf(process.platform === "darwin")("the computer use plugin", () => {
	it("starts its driver on the computer, through the hub, and gets its answer", async () => {
		stack.pis[0]?.run("plugin", "install", COMPUTER_USE, "--yes");
		const status = await ask("computer use status");
		expect(status).toContain("accessibility");
	});
});

describe("rule 6: removing the computer", () => {
	it("ends what is open on it at once, and takes it out of Pi", async () => {
		await away.getByRole("textbox", { name: "Message" }).click();
		await away.keyboard.type("run: sleep 600; echo never");
		await away.keyboard.press("Enter");
		await expect.poll(() => spawnSync("pgrep", ["-f", "sleep 600"]).status).toBe(0);
		await list.getByRole("button", { name: "More for Workshop" }).click();
		await list.getByRole("button", { name: "Remove" }).click();
		await list.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await list.getByText("Let your Pis work on a computer").waitFor();
		// pi-env ends what it ran with the connection it ran for.
		await expect.poll(() => spawnSync("pgrep", ["-f", "sleep 600"]).status, { timeout: 5_000 }).toBe(1);
		await expect
			.poll(async () => JSON.parse(await machine.piEnv("status")).relay?.relay, { timeout: 30_000 })
			.toBe("revoked");
		await expect.poll(() => ask("run: echo still here"), { timeout: 30_000 }).not.toBe("still here");
	});
});

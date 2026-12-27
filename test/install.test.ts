// The plugin as people get it: from Git, by its address on GitHub. Only a real Pi shows whether it loads then.
// It tries what is committed.

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PLUGIN } from "../packages/hub/src/features/hosts/contract.ts";
import { freePort } from "../scripts/local/free-port.ts";
import { type Stack, startStack } from "../scripts/local/stack.ts";
import { startBrowser } from "./support/browser.ts";
import { arrived, connectPi, signIn } from "./support/person.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
let github: string;
let stack: Stack;
let browser: Browser;

beforeAll(async () => {
	github = mkdtempSync(join(realpathSync(tmpdir()), "gangway-github-"));
	execFileSync("git", ["clone", "--quiet", "--bare", `file://${root}`, github]);
	stack = await startStack({ names: ["install"], port: await freePort(), github, say: () => {} });
	browser = await startBrowser();
});

afterAll(async () => {
	await browser?.close();
	await stack?.stop();
	if (github !== undefined) rmSync(github, { recursive: true, force: true });
});

it("loads on a Pi, in its server, its pages and a session", async () => {
	const home = await (await browser.newContext()).newPage();
	const away = await (await browser.newContext()).newPage();
	await connectPi(home, away, stack.pis[0]?.link ?? "", { hub: stack.hub, name: "Installed" });
	await signIn(away);
	await away.getByRole("button", { name: "Connect" }).click();
	await away.locator('[data-status="online"]').waitFor({ timeout: 60_000 });
	await away.getByRole("link", { name: /Installed/ }).click();
	await arrived(away, stack.hub.replace("hub.", "installed."));
	await away.getByRole("button", { name: "Coding" }).click();
	await away.getByRole("textbox", { name: "Message" }).click();
	await away.keyboard.type("publish a page");
	await away.keyboard.press("Enter");
	// The tool is the worker's, which runs in a session alone.
	await away.getByText(/Done:.*[0-9a-f]{32}\./).waitFor({ timeout: 60_000 });
});

it("brings none of the hub's packages along", () => {
	const files = readdirSync(stack.pis[0]?.home ?? "", { recursive: true, encoding: "utf8" });
	const installed = files.filter((path) => path.includes("plugin-sources"));
	expect(installed.some((path) => path.endsWith("packages/plugin/plugin.json"))).toBe(true);
	expect(installed.filter((path) => /node_modules\/./.test(path))).toEqual([]);
});

// Pi loads all of a plugin's server code over what runs, and refuses more there than at its first start.
it("is updated while it runs", () => {
	const work = mkdtempSync(join(realpathSync(tmpdir()), "gangway-newer-"));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@example.com", ...args], { cwd: work });
	try {
		git("clone", "--quiet", `file://${github}`, ".");
		appendFileSync(join(work, "packages/plugin/people/guests.ts"), "\nexport const newer = true;\n");
		git("commit", "--quiet", "--all", "--message", "newer");
		git("push", "--quiet", "origin", "HEAD");
		stack.pis[0]?.run("plugin", "update", PLUGIN);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
});

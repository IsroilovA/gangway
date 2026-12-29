#!/usr/bin/env node
// A temporary Pi with the plugin from this repository, applied again at each change. Nothing of it outlives it.
//
//   dev-pi.mjs                             start it on a free port, print an owner link, watch; Ctrl-C (or SIGTERM)
//                                          stops and removes it
//   dev-pi.mjs --name two [--port 18931]   another beside it, a port of your choice
//   dev-pi.mjs --model http://127.0.0.1:…/v1     with a model that answers (`scripts/local/model.ts`), else one that never does
//   dev-pi.mjs --github /a/repository          with the plugin from Git there, as people install it from GitHub
//   dev-pi.mjs [--name two] pi login --link     any pi-roam command against the running one
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN } from "../packages/hub/src/features/hosts/contract.ts";
import { endsWithThis } from "./local/ends-with-this.ts";

const args = process.argv.slice(2);
const name = `gangway-dev-${option("--name") ?? "one"}`;
if (!/^[a-z0-9-]+$/.test(name)) throw new Error("--name: lower case letters, digits and -");
const port = option("--port") ?? "0";
if (port === "8799") throw new Error("--port: 8799 is the default Pi's");
const model = option("--model") ?? "http://127.0.0.1:1/v1";
const github = option("--github");

const repo = fileURLToPath(new URL("..", import.meta.url));
const home = join(realpathSync(tmpdir()), name);

/** Takes `flag` and its value out of the arguments. */
function option(flag) {
	const at = args.indexOf(flag);
	return at === -1 ? undefined : args.splice(at, 2)[1];
}

/** Runs pi-roam against this Pi only: a home of its own, and nothing inherited from a Pi this may run inside. */
function pi(...rest) {
	const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", LANG: "en_US.UTF-8", TERM: "dumb" };
	const command = join(repo, "node_modules/.bin/pi-roam");
	return spawnSync(command, [...rest, "--pi", name], { env, cwd: repo, stdio: "inherit" }).status ?? 1;
}

if (args[0] === "pi") {
	if (!existsSync(home)) throw new Error(`${name} isn't running`);
	process.exit(pi(...args.slice(1)));
}

if (existsSync(home)) throw new Error(`${home} is there already: another one runs`);
const end = endsWithThis(home);
async function stop(code) {
	await end();
	process.exit(code);
}
// Ctrl-C, a polite kill, and the terminal closing.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(0));

const config = join(home, ".config", "pi", "server", name);
mkdirSync(config, { recursive: true });
// Without any model no session starts, and without a session no worker facet runs.
const local = { baseUrl: model, api: "openai-completions", apiKey: "none", models: [{ id: "scripted" }] };
writeFileSync(join(config, "models.json"), JSON.stringify({ providers: { local } }));

if (github !== undefined) {
	// Pi takes no folder as a Git source. Git itself puts this one in GitHub's place.
	const address = PLUGIN.replace("git:", "https://");
	writeFileSync(join(home, ".gitconfig"), `[url "file://${github}"]\n\tinsteadOf = ${address}\n`);
}

const FOLDERS = ["packages/plugin", "packages/protocol"];
/** What Pi gets for the repository, which it refuses: the Pi Roam that runs is in there. */
const source = join(home, "gangway");
function copy() {
	rmSync(source, { recursive: true, force: true });
	for (const path of ["package.json", ...FOLDERS]) cpSync(join(repo, path), join(source, path), { recursive: true });
}
copy();

if (pi("start", "--port", port) !== 0) await stop(1);
// Exit 1 also when it installed but didn't build: watching goes on, so the next save mends it.
pi("plugin", "install", github === undefined ? source : PLUGIN, "--yes");
pi("login", "--link");
console.log(`log: ${join(home, "Library/Logs/Pi/pis", name, "logs/server.log")}`);

let timer;
for (const folder of FOLDERS) {
	watch(join(repo, folder), { recursive: true }, (_event, file) => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			console.log(`\n${file} changed`);
			copy();
			pi("apply");
		}, 200);
	});
}

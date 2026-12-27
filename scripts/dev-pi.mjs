#!/usr/bin/env node
// A temporary Pi with the plugin from a working folder, applied again at each change. Nothing of it outlives it.
//
//   dev-pi.mjs [repository]                start it on a free port, print an owner link, watch; Ctrl-C (or SIGTERM)
//                                          stops and removes it
//   dev-pi.mjs --name two [--port 18931]   another beside it, a port of your choice
//   dev-pi.mjs --model http://127.0.0.1:…/v1     with a model that answers (`scripts/local/model.ts`), else one that never does
//   dev-pi.mjs --github /a/repository          with the plugin from Git there, as people install it from GitHub
//   dev-pi.mjs [--name two] pi login --link     any pi-roam command against the running one
//
// It runs the Pi Roam the repository's devDependencies pin, from a folder of its own: Pi refuses a folder source that
// holds the running Pi's plugins, which the repository's node_modules does. Fetched once (400 MB), kept in the temporary folder.
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	watch,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { PLUGIN } from "../packages/hub/src/features/hosts/contract.ts";

const args = process.argv.slice(2);
const name = `gangway-dev-${option("--name") ?? "one"}`;
if (!/^[a-z0-9-]+$/.test(name)) throw new Error("--name: lower case letters, digits and -");
const port = option("--port") ?? "0";
if (port === "8799") throw new Error("--port: 8799 is the default Pi's");
const model = option("--model") ?? "http://127.0.0.1:1/v1";
const github = option("--github");
const passed = args[0] === "pi" ? args.slice(1) : undefined;

const home = join(realpathSync(tmpdir()), name);
const repoFile = join(home, "repository");
if (passed !== undefined && !existsSync(repoFile)) throw new Error(`${name} isn't running`);
const repo = passed === undefined ? realpathSync(resolve(args[0] ?? ".")) : readFileSync(repoFile, "utf8");
const version = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).devDependencies["@earendil-works/pi-roam"];
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("package.json: pin @earendil-works/pi-roam exactly");
const runtime = join(realpathSync(tmpdir()), `gangway-pi-roam-${version}`);
const command = join(runtime, "node_modules", ".bin", "pi-roam");

/** Takes `flag` and its value out of the arguments. */
function option(flag) {
	const at = args.indexOf(flag);
	return at === -1 ? undefined : args.splice(at, 2)[1];
}

/** Runs pi-roam against this Pi only: a home of its own, and nothing inherited from a Pi this may run inside. */
function pi(...rest) {
	// Without a voice: the terminal it would write to may be gone, and with it the command.
	const stdio = rest[0] === "stop" ? "ignore" : "inherit";
	const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", LANG: "en_US.UTF-8", TERM: "dumb" };
	return spawnSync(command, [...rest, "--pi", name], { env, cwd: repo, stdio }).status ?? 1;
}

if (passed !== undefined) process.exit(pi(...passed));

if (existsSync(home))
	throw new Error(
		`${home} is there already: another one runs, or was killed (then: "pi stop", and delete that folder)`,
	);
/** Ctrl-C, a polite kill, and the terminal closing. */
const ENDS = ["SIGINT", "SIGTERM", "SIGHUP"];

if (!existsSync(command)) await fetchRuntime();

/** Into a folder of its own first, so one stopped halfway, or a second one beside it, leaves none half made. */
async function fetchRuntime() {
	console.log(`fetching Pi Roam ${version}`);
	const making = mkdtempSync(`${runtime}-`);
	const args = ["install", "--prefix", making, "--no-audit", "--no-fund", "--ignore-scripts"];
	const npm = spawn("npm", [...args, `@earendil-works/pi-roam@${version}`], { cwd: making, stdio: "inherit" });
	const end = () => npm.kill();
	for (const signal of ENDS) process.on(signal, end);
	const status = await new Promise((resolve) => npm.once("exit", resolve));
	for (const signal of ENDS) process.off(signal, end);
	if (status === 0 && !existsSync(runtime)) return renameSync(making, runtime);
	rmSync(making, { recursive: true, force: true });
	if (npm.killed) process.exit(0);
	if (status !== 0) throw new Error("npm install failed");
}

const config = join(home, ".config", "pi", "server", name);
mkdirSync(config, { recursive: true });
writeFileSync(repoFile, repo);
// Without any model no session starts, and without a session no worker facet runs.
const local = { baseUrl: model, api: "openai-completions", apiKey: "none", models: [{ id: "scripted" }] };
writeFileSync(join(config, "models.json"), JSON.stringify({ providers: { local } }));

if (github !== undefined) {
	// Pi takes no folder as a Git source. Git itself puts this one in GitHub's place.
	const address = PLUGIN.replace("git:", "https://");
	writeFileSync(join(home, ".gitconfig"), `[url "file://${github}"]\n\tinsteadOf = ${address}\n`);
}

/** What still runs with this home: Pi keeps its terminals running over a restart, each held by a program of its own. */
function leftRunning() {
	const { stdout } = spawnSync("ps", ["eww", "-axo", "pid=,command="], {
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	return stdout.split("\n").filter((line) => line.split(" ").includes(`HOME=${home}`));
}

async function endTerminals() {
	const folders = new Set();
	for (let tries = 0; tries < 50; tries++) {
		const left = leftRunning();
		if (left.length === 0) break;
		for (const line of left) {
			// `pi-env hold <folder> <terminal>`: where this home's terminals are listed.
			const folder = / hold (\/\S*\/pi-env-\d+\/\w+) /.exec(line)?.[1];
			if (folder !== undefined) folders.add(folder);
			try {
				process.kill(Number.parseInt(line, 10), tries < 25 ? "SIGTERM" : "SIGKILL");
			} catch {
				// It ended with the one before it.
			}
		}
		await sleep(100);
	}
	for (const folder of folders) rmSync(folder, { recursive: true, force: true });
}

let stopped = false;
async function stop(code) {
	if (stopped) return;
	stopped = true;
	// Its folder goes only once its server is gone.
	if (pi("stop") === 0) {
		await endTerminals();
		rmSync(home, { recursive: true, force: true });
	}
	process.exit(code);
}
for (const signal of ENDS) process.on(signal, () => stop(0));

if (pi("start", "--port", port) !== 0) await stop(1);
// Exit 1 also when it installed but didn't build: watching goes on, so the next save mends it.
pi("plugin", "install", github === undefined ? repo : PLUGIN, "--yes");
pi("login", "--link");
console.log(`log: ${join(home, "Library/Logs/Pi/pis", name, "logs/server.log")}`);

let timer;
for (const folder of ["packages/plugin", "packages/protocol"]) {
	watch(join(repo, folder), { recursive: true }, (_event, file) => {
		if (file?.includes("node_modules")) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			console.log(`\n${file} changed`);
			pi("apply");
		}, 200);
	});
}

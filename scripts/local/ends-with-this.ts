// What a program starts and writes, gone once it is, however it ended. A second program sees to it: its input closes with
// the first one, also when that is killed.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

/** Ends what has `folder` as its HOME or TMPDIR, or a folder in it, and removes it: when this program ends, or before by the answer. */
export function endsWithThis(folder: string): () => Promise<void> {
	// Detached: Ctrl-C and a closed terminal end the whole group. Without our TMPDIR: it isn't one of those it ends.
	const keeper = spawn(process.execPath, [import.meta.filename, folder], {
		detached: true,
		env: { PATH: process.env.PATH },
		stdio: ["pipe", "ignore", "inherit"],
	});
	const gone = new Promise<void>((resolve) => keeper.once("exit", () => resolve()));
	return () => {
		keeper.stdin.end();
		return gone;
	};
}

/** Gives this program, and all it starts from now on, a temporary folder that ends with it. */
export function ownTemporaryFolder(): () => Promise<void> {
	const folder = mkdtempSync(join(realpathSync(tmpdir()), "gangway-"));
	process.env.TMPDIR = folder;
	return endsWithThis(folder);
}

/** What runs with `folder` as its HOME or TMPDIR, or one in it. */
function running(folder: string) {
	const signs = ["HOME", "TMPDIR"].flatMap((name) => [` ${name}=${folder} `, ` ${name}=${folder}/`]);
	const { stdout } = spawnSync("ps", ["eww", "-axo", "pid=,ppid=,command="], {
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	return stdout
		.split("\n")
		.filter((line) => signs.some((sign) => `${line} `.includes(sign)))
		.map((line) => {
			const [pid = 0, parent = 0] = line.trim().split(/\s+/, 2).map(Number);
			return { pid, parent, line };
		});
}

function kill(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
	try {
		process.kill(pid, signal);
	} catch {
		// It ended meanwhile.
	}
}

if (import.meta.main) {
	const [folder = ""] = process.argv.slice(2);
	await text(process.stdin);
	const asked = new Set<number>();
	const terminals = new Set<string>();
	const patience = Date.now() + 20_000;
	for (let left = running(folder); left.length > 0; left = running(folder)) {
		const pids = new Set(left.map(({ pid }) => pid));
		for (const { pid, parent, line } of left) {
			// `pi-env hold <folder> <terminal>`: a terminal, which outlives its Pi, and where Pi lists it.
			const listed = / hold (\/\S*\/pi-env-\d+\/\w+) /.exec(line)?.[1];
			if (listed !== undefined) terminals.add(listed);
			if (Date.now() > patience) kill(pid, "SIGKILL");
			// Once, and only the first of a family, which ends its own: Pi's server removes its files at the first, and dies of a second.
			else if (!pids.has(parent) && !asked.has(pid)) kill(pid, "SIGTERM");
			else continue;
			asked.add(pid);
		}
		await sleep(100);
	}
	for (const path of [...terminals, folder]) rmSync(path, { recursive: true, force: true, maxRetries: 20 });
}

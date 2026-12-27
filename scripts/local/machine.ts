// A computer for the tests, in a home of its own: enrolled with the code of the hub's command, and with an agent that can
// go away and come back. What the command itself does, the hub's `machines.test.ts` tries.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type LocalMachine = {
	/** The home folder that all of it is in. */
	readonly home: string;
	/** The agent, without which it is offline. */
	readonly start: () => void;
	readonly stop: () => Promise<void>;
	/** What pi-env answers to a command: `status`, `uninstall`. */
	readonly piEnv: (...command: string[]) => Promise<string>;
	/** Stops it and removes what it wrote. */
	readonly remove: () => Promise<void>;
};

/** Adds one with `command`, as the hub shows it. Rejects with what the command said when it fails. */
export async function addMachine(command: string): Promise<LocalMachine> {
	const home = mkdtempSync(join(realpathSync(tmpdir()), "gangway-machine-"));
	const state = join(home, "state");
	const piEnvAt = join(home, "pi-env");
	const env = { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", LANG: "en_US.UTF-8" };
	let agent: ChildProcess | undefined;

	const run = (program: string, args: readonly string[]): Promise<string> =>
		new Promise((resolve, reject) => {
			const child = spawn(program, args, { env, cwd: home });
			let out = "";
			let all = "";
			child.stdout.on("data", (bytes) => {
				out += bytes;
				all += bytes;
			});
			child.stderr.on("data", (bytes) => {
				all += bytes;
			});
			child.on("error", reject);
			child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(all.trim()))));
		});
	const piEnv = (...args: string[]) => run(piEnvAt, [...args, "--state", state]);
	const stop = async () => {
		const running = agent;
		agent = undefined;
		if (running === undefined || running.exitCode !== null) return;
		const gone = new Promise((resolve) => running.once("exit", resolve));
		running.kill();
		await gone;
	};
	const start = () => {
		agent = spawn(piEnvAt, ["agent", "--state", state], { env, cwd: home, stdio: "ignore" });
	};
	const remove = async () => {
		await stop();
		// Terminals outlive the agent.
		await run("pkill", ["-f", `^${piEnvAt} hold `]).catch(() => {});
		// A shell that ends may still write its history.
		rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	};
	try {
		const [, gateway = "", code = ""] =
			/^curl -fsSL (\S+)\/add-computer\.sh \| GANGWAY_CODE=(\S+) sh$/.exec(command) ?? [];
		const program = await fetch(`${gateway}/pi-env/${process.platform}-${process.arch}`);
		if (!program.ok) throw new Error(`The hub gave no pi-env: ${program.status}`);
		writeFileSync(piEnvAt, new Uint8Array(await program.arrayBuffer()), { mode: 0o755 });
		await piEnv("enroll", "--gateway", gateway, "--code", code);
	} catch (error) {
		await remove();
		throw error;
	}
	start();
	return { home, start, stop, piEnv, remove };
}

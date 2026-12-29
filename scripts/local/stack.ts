// All of Gangway on this computer: the hub, a sign-in service, a scripted model and temporary Pis with the plugin.
// `npm run try` shows it to a person, `npm run test:pi` tests it.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.ts";
import { startModel } from "./model.ts";
import { CLIENT, startProvider } from "./provider.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

export type Program = {
	readonly child: ChildProcess;
	readonly gone: Promise<void>;
	readonly stop: () => Promise<void>;
};

export type LocalPi = {
	/** Signs its owner in to it at its local address, once. */
	readonly link: string;
	/** The folder that all of it is in. */
	readonly home: string;
	/** Runs a `pi-roam` command against it. */
	readonly run: (...command: string[]) => void;
};

export type Stack = {
	readonly hub: string;
	/** As many as were asked for, by their names. */
	readonly pis: readonly LocalPi[];
	/** What runs, to be told when one of them ends by itself. */
	readonly programs: () => readonly Program[];
	readonly startHub: () => Promise<void>;
	readonly stopHub: () => Promise<void>;
	/** Stops everything. What it wrote goes with the temporary folder. */
	readonly stop: () => Promise<void>;
};

type Options = {
	/** Starts a Pi for each. Tells them from others beside them. */
	readonly names: readonly string[];
	/** The hub's. */
	readonly port: number;
	readonly say: (line: string) => void;
	/** A Git repository in GitHub's place: the Pis get the plugin from there, as people do, not from this folder. */
	readonly github?: string;
};

/** Builds the hub's pages. Answers their folder. */
export function buildPages(): string {
	const built = spawnSync("npm", ["run", "build", "--silent"], {
		cwd: root,
		// A test's own would make React's development build of them.
		env: { ...process.env, NODE_ENV: "production" },
		stdio: ["ignore", "ignore", "inherit"],
	});
	if (built.status !== 0) throw new Error("The pages could not be built. Did you run npm install?");
	return join(root, "packages/hub/dist");
}

export async function startStack({ names, port, say, github }: Options): Promise<Stack> {
	const endings: (() => void | Promise<void>)[] = [];
	const stop = async () => {
		// The last first: what started later uses what was there.
		for (const end of endings.splice(0).reverse()) await end();
	};
	try {
		return await start();
	} catch (error) {
		await stop();
		throw error;
	}

	async function start(): Promise<Stack> {
		say("Building the hub's pages…");
		buildPages();

		// Below one name, as on a real domain: to a browser, `a.localhost` and `b.localhost` have nothing to do with each other.
		const domain = "gangway.localhost";
		const hub = `http://hub.${domain}:${port}`;
		const provider = await startProvider(`${hub}/api/auth/callback/email`, {
			owner: { sub: "1", email: "owner@example.com", email_verified: true, name: "Owner" },
			guest: { sub: "3", email: "guest@example.com", email_verified: true, name: "Guest" },
			stranger: { sub: "2", email: "stranger@example.com", email_verified: true, name: "Stranger" },
		});
		endings.push(provider.stop);
		const model = await startModel();
		endings.push(model.stop);

		const env = {
			PATH: process.env.PATH,
			TMPDIR: tmpdir(),
			HUB_URL: hub,
			PI_DOMAIN: domain,
			LISTEN: `127.0.0.1:${port}`,
			DATA_FOLDER: mkdtempSync(join(tmpdir(), "gangway-hub-")),
			HUB_SECRET: randomBytes(32).toString("hex"),
			OWNER_EMAIL: "owner@example.com",
			SIGN_IN: "email",
			SIGN_IN_EMAIL_LABEL: "Continue with email",
			SIGN_IN_EMAIL_DISCOVERY_URL: provider.discoveryUrl,
			SIGN_IN_EMAIL_CLIENT_ID: CLIENT.id,
			SIGN_IN_EMAIL_CLIENT_SECRET: CLIENT.secret,
		};
		let hubProgram: Program | undefined;
		const stopHub = async () => {
			await hubProgram?.stop();
			hubProgram = undefined;
		};
		const startHub = async () => {
			hubProgram = run("packages/hub/src/main.ts", [], env);
			await printed(hubProgram, "The hub is at");
		};
		endings.push(stopHub);
		await startHub();

		say("Starting temporary Pis…");
		const started: Awaited<ReturnType<typeof startPi>>[] = [];
		for (const name of names) started.push(await startPi(name, model.url));
		return {
			hub,
			pis: started.map(({ pi }) => pi),
			programs: () => [...(hubProgram === undefined ? [] : [hubProgram]), ...started.map(({ program }) => program)],
			startHub,
			stopHub,
			stop,
		};
	}

	async function startPi(name: string, model: string): Promise<{ readonly pi: LocalPi; readonly program: Program }> {
		// A port of its own, so that it is at the same address after a restart.
		const from = github === undefined ? [] : ["--github", github];
		const program = run(
			"scripts/dev-pi.mjs",
			["--name", name, "--port", String(await freePort()), "--model", model, ...from],
			process.env,
		);
		endings.push(program.stop);
		const said = await printed(program, "\nlog: ");
		const link = said.match(/http:\/\/\S+\/sign-in\/owner\/#\S+/g)?.at(-1);
		if (link === undefined) throw new Error(`The Pi started without a link:\n${said}`);
		const command = (...rest: string[]) => {
			const args = [join(root, "scripts/dev-pi.mjs"), "--name", name, "pi", ...rest];
			const { status } = spawnSync(process.execPath, args, { stdio: "ignore" });
			if (status !== 0) throw new Error(`pi-roam ${rest.join(" ")} failed`);
		};
		return { pi: { link, home: join(realpathSync(tmpdir()), `gangway-dev-${name}`), run: command }, program };
	}
}

function run(script: string, args: readonly string[], env: NodeJS.ProcessEnv): Program {
	const child = spawn(process.execPath, [join(root, script), ...args], {
		cwd: root,
		env,
		stdio: ["ignore", "pipe", "inherit"],
	});
	const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
	return {
		child,
		gone,
		stop: () => {
			child.kill("SIGINT");
			return gone;
		},
	};
}

/** All that `program` printed until a line with `sign`. */
function printed({ child, gone }: Program, sign: string): Promise<string> {
	return new Promise((resolve, reject) => {
		let text = "";
		child.stdout?.on("data", (chunk: Buffer) => {
			text += chunk;
			if (text.includes(sign)) resolve(text);
		});
		void gone.then(() => reject(new Error(`It stopped before it was ready:\n${text}`)));
	});
}

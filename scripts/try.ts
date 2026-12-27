// Tries Gangway on this computer: a hub, a sign-in service that takes any password, and two temporary Pis with the
// plugin and a scripted model. Nothing leaves this computer, and nothing is left on it: Ctrl-C stops and removes everything.
//
//   npm run try                    the hub on port 4600
//   npm run try -- --port 4700     on another

import { parseArgs } from "node:util";
import { startStack } from "./local/stack.ts";

// The sign-in service's, about using it for real.
console.info = console.warn = () => {};

const { port } = parseArgs({ options: { port: { type: "string", default: "4600" } } }).values;
const stopping = new AbortController();
const asked = new Promise<void>((resolve) => stopping.signal.addEventListener("abort", () => resolve()));
// Ctrl-C, a polite kill, and the terminal closing.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stopping.abort());

try {
	const stack = await startStack({
		names: ["try", "try-two"],
		port: Number(port),
		say: (line) => console.log(line),
		signal: stopping.signal,
	});
	const [first, second] = stack.pis;
	console.log(`
The hub:      ${stack.hub}
First Pi:     ${first?.link}
Second Pi:    ${second?.link}

1. Open the first Pi, then Coding, the gear at the bottom left, and Gangway. Connect it to the hub, with the name Mac.
2. At the hub, sign in as "owner", with any password. Approve the code, and open your Pi.

Then, in any order:
- Another Pi:   connect the second one too. The menu with your Pi's name, at the top, goes from one to the other.
- The app:      in Chrome, install the hub as an app. It opens your Pis inside.
- A guest:      in a session, press the person above the message field, then Create link. Open the link in a private
                window, choose Continue, and type a name. With email, sign in as "guest".
- A page:       ask the agent to "publish a page". The hub lists it under Pages.
- A computer:   at the hub, Computers, Add a computer. Paste the command into another terminal: nothing is installed.
                Then make a new project in Pi, with a folder on that computer.

The agent is a script. It knows "publish a page", "publish a public page", "publish it again", "publish it again as sea-trip", "delete the page",
"run: pwd" and "open port 5173".

Ctrl-C stops and removes everything.
`);
	await Promise.race([asked, ...stack.programs().map(({ gone }) => gone)]);
	if (!stopping.signal.aborted) {
		console.error("One of the programs stopped by itself.");
		process.exitCode = 1;
	}
	console.log("\nStopping, and removing everything…");
	await stack.stop();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
process.exit();

// Starts the hub.

import { consoleLog } from "./core/log.ts";
import { readSettings } from "./core/settings.ts";
import { startHub } from "./hub.ts";

try {
	const settings = readSettings(process.env);
	const hub = await startHub(settings, consoleLog);
	const { listen } = settings;
	const where = "path" in listen ? listen.path : `${listen.host}:${listen.port}`;
	consoleLog.info(`The hub is at ${settings.hub} and listens on ${where}`);
	if (settings.providers.length === 0)
		consoleLog.info("No way to sign in is set up (SIGN_IN). Until then, src/owner-link.ts prints a link");
	if (settings.hub.startsWith("https:") && settings.addressHeader === undefined)
		consoleLog.info("ADDRESS_HEADER is not set: behind a proxy, all visitors share one limit of attempts");
	let stopping = false;
	const stop = () => {
		if (stopping) return;
		stopping = true;
		void hub.stop();
	};
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}

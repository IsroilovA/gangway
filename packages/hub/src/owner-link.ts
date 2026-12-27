// Prints a link that signs the owner in, once: for the first start, and for when a provider is down or set up wrongly.
// Run it on the server, beside the running hub.

import { readSettings } from "./core/settings.ts";
import { makeOwnerLink } from "./features/sign-in/owner-link.ts";

try {
	console.log(`Works once, for ten minutes:\n\n${await makeOwnerLink(readSettings(process.env))}\n`);
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}

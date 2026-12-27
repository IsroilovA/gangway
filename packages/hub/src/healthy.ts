// Whether the hub beside this program answers: asked by Docker, and by an update before it trusts a new version.

import { get } from "node:http";
import { readSettings } from "./core/settings.ts";

const { hub, listen } = readSettings(process.env);
const at = "path" in listen ? { socketPath: listen.path } : listen;

get({ ...at, path: "/sign-in", headers: { host: new URL(hub).host }, timeout: 5_000 }, ({ statusCode }) => {
	process.exit(statusCode === 200 ? 0 : 1);
})
	.on("timeout", () => process.exit(1))
	.on("error", () => process.exit(1));

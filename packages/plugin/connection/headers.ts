// What of a browser's headers a local request has, whoever it is for.

import { type Headers, HOP_BY_HOP } from "../../protocol/index.ts";

/** Set anew for the local request, or about a connection that isn't this one. */
const DROPPED = new Set([
	...HOP_BY_HOP,
	"content-length",
	"expect",
	"forwarded",
	"host",
	"sec-websocket-extensions",
	"sec-websocket-key",
	"sec-websocket-protocol",
	"sec-websocket-version",
]);

/** The rest of `headers`, with their names in lower case. */
export const keptHeaders = (headers: Headers): [string, string][] =>
	headers
		.map(([name, value]): [string, string] => [name.toLowerCase(), value])
		.filter(([name]) => !DROPPED.has(name) && !name.startsWith("x-forwarded-"));

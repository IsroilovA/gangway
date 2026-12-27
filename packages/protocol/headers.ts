// What both ends know about HTTP headers.

import type { Headers } from "./messages.ts";

/** Of one connection only (RFC 9110, 7.6.1), so never passed on, whichever way. */
export const HOP_BY_HOP: readonly string[] = [
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
];

/** Node's raw headers, names and values in turn, as pairs. */
export function headerPairs(raw: readonly string[]): Headers {
	const found: (readonly [string, string])[] = [];
	for (let at = 0; at + 1 < raw.length; at += 2) found.push([raw[at] ?? "", raw[at + 1] ?? ""]);
	return found;
}

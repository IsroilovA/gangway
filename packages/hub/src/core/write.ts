// Writes an answer: the front door each of the hub's routes, and whoever answers at an address below the domain its own.

import type { ServerResponse } from "node:http";
import { pipeline, Readable } from "node:stream";
import type { Answer } from "./answer.ts";
import type { Settings } from "./settings.ts";

/** The hub's pages run only its own code, in no frame. */
export const PAGE_POLICY =
	"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** What an answer of the hub's own says, unless it says otherwise. */
const SAFE_HEADERS: readonly (readonly [string, string])[] = [
	["content-security-policy", PAGE_POLICY],
	["cross-origin-opener-policy", "same-origin"],
	["cross-origin-resource-policy", "same-origin"],
	["referrer-policy", "same-origin"],
	["x-content-type-options", "nosniff"],
];

export function write(response: ServerResponse, answer: Answer, settings: Pick<Settings, "hub">): void {
	if (answer.body instanceof Readable) {
		writeHead(response, answer, settings);
		// It ends with the response, also with one that is over already.
		return void pipeline(answer.body, response, () => {});
	}
	if (response.destroyed) return;
	// Bytes are sent as they are, never a copy: it would stay for as long as a browser takes to read it.
	const body = typeof answer.body === "string" ? Buffer.from(answer.body) : answer.body;
	writeHead(response, { ...answer, length: body.byteLength }, settings);
	response.end(response.req.method === "HEAD" ? undefined : body);
}

/** The start of an answer whose body its writer sends: `length` bytes, if that is known. */
export function writeHead(
	response: ServerResponse,
	{ status, headers: given, length }: Pick<Answer, "status" | "headers"> & { readonly length?: number },
	{ hub }: Pick<Settings, "hub">,
): void {
	const own = new Set(given.map(([name]) => name));
	const headers = [
		...SAFE_HEADERS.filter(([name]) => !own.has(name)),
		...given,
		...(length === undefined ? [] : [["content-length", String(length)] as const]),
	];
	if (hub.startsWith("https:")) headers.push(["strict-transport-security", "max-age=31536000"]);
	// A body that wasn't read to its end would be taken for the next request.
	if (!response.req.complete) headers.push(["connection", "close"]);
	response.writeHead(status, headers.flat());
}

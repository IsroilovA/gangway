// Which headers cross the relay. A browser's words about who it is stay here, and so do the hub's cookies. Pi needs none:
// the hub says who comes. A dev server is any program, and keeps those it set itself.

import type { IncomingMessage } from "node:http";
import { type Headers, HOP_BY_HOP, headerPairs, type RequestHead } from "@gangway/protocol";
import { isHubs } from "../../core/cookies.ts";

const NOT_ASKED = new Set([
	...HOP_BY_HOP,
	"expect",
	"forwarded",
	"host",
	"sec-websocket-extensions",
	"sec-websocket-key",
	"sec-websocket-version",
	"true-client-ip",
	"x-real-ip",
]);

/** What proxies say about a visitor, and what the plugin says to its Pi. */
const NOT_ASKED_STARTS = ["cf-", "x-forwarded-", "x-gangway-"];

/** What answers at a host: its Pi, or a program behind one of its ports. */
export type Whose = "pi" | "program";

/** A browser's request as its host gets it. */
export const requestHead = ({ method = "GET", url = "/", rawHeaders }: IncomingMessage, whose: Whose): RequestHead => ({
	method,
	path: url,
	headers: requestHeaders(rawHeaders, whose),
});

/** A browser's request headers as its host gets them. `raw`: Node's, names and values in turn. */
export function requestHeaders(raw: readonly string[], whose: Whose): Headers {
	const headers = headerPairs(raw);
	const named = namedByConnection(headers);
	return headers.flatMap(([given, value]) => {
		const name = given.toLowerCase();
		if (NOT_ASKED.has(name) || named.has(name) || NOT_ASKED_STARTS.some((start) => name.startsWith(start))) return [];
		if (name !== "cookie") return [[given, value] as const];
		const cookies = whose === "pi" ? [] : value.split(";").filter((cookie) => !isHubs(cookie));
		return cookies.length === 0 ? [] : [[given, cookies.join(";").trim()] as const];
	});
}

/**
 * A program's `Set-Cookie` for its own address alone: with a `Domain` it would go to the hub, to every Pi and to every
 * other dev server too. `undefined`: it is, or would be read as, one of the hub's.
 */
function ownCookie(value: string): string | undefined {
	const [pair = "", ...attributes] = value.split(";");
	if (!/^\s*[^=\s]/.test(pair) || !pair.includes("=") || isHubs(pair)) return undefined;
	return [pair, ...attributes.filter((each) => !/^\s*domain\s*(=|$)/i.test(each))].join(";");
}

const NOT_ANSWERED = new Set([
	...HOP_BY_HOP,
	// They would act on this address as a whole, whose cookies are the hub's.
	"alt-svc",
	"clear-site-data",
	"strict-transport-security",
	// A cache in front of the hub would keep one person's answer for all.
	"cdn-cache-control",
	"cloudflare-cdn-cache-control",
	"surrogate-control",
]);

/**
 * A host's answer headers as the browser gets them. `undefined`: its length is none, or two. `framer`: who
 * besides the host itself may show it in a frame.
 */
export function answerHeaders(headers: Headers, whose: Whose, framer?: string): Headers | undefined {
	const named = namedByConnection(headers);
	const kept = headers
		.filter(([name]) => !NOT_ANSWERED.has(name.toLowerCase()) && !named.has(name.toLowerCase()))
		.flatMap(([name, value]) => {
			const kept = keptValue(name.toLowerCase(), value, whose);
			return kept === undefined ? [] : [[name, kept] as const];
		});
	const lengths = kept.filter(([name]) => name.toLowerCase() === "content-length");
	if (lengths.length > 1 || lengths.some(([, value]) => !/^\d+$/.test(value))) return undefined;
	if (!kept.some(([name]) => name.toLowerCase() === "cache-control")) kept.push(["cache-control", "private"]);
	// Beside the host's own policy, which it only narrows: no page of another Pi shows this one in a frame.
	kept.push([
		"content-security-policy",
		["frame-ancestors 'self'", ...(framer === undefined ? [] : [framer])].join(" "),
	]);
	return kept;
}

function keptValue(name: string, value: string, whose: Whose): string | undefined {
	if (name === "set-cookie") return whose === "pi" ? undefined : ownCookie(value);
	return name === "cache-control" ? forOne(value) : value;
}

/** `value` of a `Cache-Control`, for the browser alone: a proxy in front would serve it without a visit. */
function forOne(value: string): string {
	const kept = value
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part !== "" && !/^(public|private|s-maxage=.*|proxy-revalidate)$/i.test(part));
	return ["private", ...kept].join(", ");
}

function namedByConnection(headers: Headers): ReadonlySet<string> {
	const values = headers.filter(([name]) => name.toLowerCase() === "connection").map(([, value]) => value);
	return new Set(values.flatMap((value) => value.split(",")).map((name) => name.trim().toLowerCase()));
}

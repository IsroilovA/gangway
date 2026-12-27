// What a route answers: data. The front door alone writes it.

import { createHash } from "node:crypto";
import type { Readable } from "node:stream";

export type Answer = {
	readonly status: number;
	readonly headers: readonly (readonly [string, string])[];
	/** One that streams goes on until either side ends it. */
	readonly body: string | Uint8Array | Readable;
};

export const json = (value: unknown, status = 200): Answer => ({
	status,
	headers: [
		["content-type", "application/json"],
		["cache-control", "no-store"],
	],
	body: JSON.stringify(value),
});

/** What went wrong, as a word the page has a text for. */
export const refusal = (status: number, error: string): Answer => json({ error }, status);

export const done: Answer = { status: 204, headers: [], body: "" };

export const redirect = (to: string, cookies: readonly string[] = []): Answer =>
	withCookies(
		{
			status: 303,
			headers: [
				["location", to],
				["cache-control", "no-store"],
			],
			body: "",
		},
		cookies,
	);

export const withCookies = (answer: Answer, cookies: readonly string[]): Answer => ({
	...answer,
	headers: [...answer.headers, ...cookies.map((cookie) => ["set-cookie", cookie] as const)],
});

/** How a page's policy names the one inline script or style it has. */
export const hashSource = (source: string): string =>
	`'sha256-${createHash("sha256").update(source).digest("base64")}'`;

/** A small page of plain HTML. Whoever makes it escapes what isn't its own. */
export const page = (html: string, status = 200): Answer => ({
	status,
	headers: [
		["content-type", "text/html; charset=utf-8"],
		["cache-control", "no-store"],
	],
	body: html,
});

const RELOAD = "top.location.reload()";

/**
 * In place of a page of the hub's that was asked for in its own frame, where only Pis show. The page around it loads
 * again, and with it comes what the hub has to say: that one has to sign in, and then the same Pi.
 */
export const outOfFrame: Answer = (() => {
	const answer = page(`<!doctype html><title>Gangway</title><script>${RELOAD}</script>`);
	const policy = `default-src 'none'; script-src ${hashSource(RELOAD)}; base-uri 'none'; frame-ancestors 'self'`;
	return { ...answer, headers: [...answer.headers, ["content-security-policy", policy]] };
})();

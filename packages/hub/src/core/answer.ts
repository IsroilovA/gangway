// What a route answers: data. The front door alone writes it.

export type Answer = {
	readonly status: number;
	readonly headers: readonly (readonly [string, string])[];
	readonly body: string | Uint8Array;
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

export const redirect = (to: string, cookies: readonly string[] = []): Answer => ({
	status: 303,
	headers: [
		["location", to],
		["cache-control", "no-store"],
		...cookies.map((cookie) => ["set-cookie", cookie] as const),
	],
	body: "",
});

/** A small page of plain HTML. Whoever makes it escapes what isn't its own. */
export const page = (html: string, status = 200): Answer => ({
	status,
	headers: [
		["content-type", "text/html; charset=utf-8"],
		["cache-control", "no-store"],
	],
	body: html,
});

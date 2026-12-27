// The pages' way to the hub. A sign-in that ended meanwhile leads to the sign-in page, and back.

/** Why the hub said no, as its word for it; `unreachable`: it didn't say anything. */
export class AskError extends Error {
	readonly why: string;
	constructor(why: string) {
		super(why);
		this.why = why;
	}
}

/** Asks the hub's own server, which answers with the types its `contract.ts` files name. */
export async function ask<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
	const response = await fetch(path, {
		method,
		...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
	}).catch(() => undefined);
	if (response === undefined) throw new AskError("unreachable");
	if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
	const why = await response.json().then(
		(answer: { error?: string }) => answer.error,
		() => undefined,
	);
	if (response.status === 401) location.assign(`/sign-in?${new URLSearchParams({ next: here() })}`);
	throw new AskError(why ?? "failed");
}

const here = (): string => location.pathname + location.search;

const WORDS: Readonly<Record<string, string>> = {
	unreachable: "Can't reach the hub. Check your connection.",
	too_many_attempts: "Too many tries. Try again in a minute.",
};

/** `own`: what the words of a page's own routes mean. */
export const wordsFor = (error: unknown, own: Readonly<Record<string, string>> = {}): string =>
	(error instanceof AskError ? (own[error.why] ?? WORDS[error.why]) : undefined) ?? "That didn't work. Try again.";

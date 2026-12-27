// The few plain requests to the hub, around its link. What it answers is checked and bounded: it is another computer.

import { type IncomingMessage, Agent as PlainAgent, request as plainRequest } from "node:http";
import { Agent as SafeAgent, request as safeRequest } from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Check, isThisComputer, parsed } from "../../protocol/index.ts";

const ANSWER_MS = 15_000;
/** For an upload: the largest page over a slow line at home. */
const UPLOAD_MS = 20 * 60_000;
/** Enough for the longest list of pages (`PAGES_MAX`). */
const ANSWER_MAX_BYTES = 256 * 1024;

export type HubAnswer<T> =
	| { readonly kind: "answer"; readonly value: T }
	/** The hub's status, when it isn't what was asked for. */
	| { readonly kind: "refused"; readonly status: number }
	| { readonly kind: "unreachable" };

type HubRequest<T> = {
	readonly method: "GET" | "POST" | "PUT" | "DELETE";
	readonly path: string;
	readonly secret?: string;
	readonly body?: unknown;
	/** A large body in place of `body`, sent as it comes. */
	readonly upload?: AsyncIterable<Uint8Array>;
	readonly answers: Check<T>;
};

const plain = new PlainAgent({ keepAlive: true });
const safe = new SafeAgent({ keepAlive: true });

/**
 * The connections to a hub at `url`. A channel's WebSocket goes over one that a plain request left open, so it is there
 * after one round trip and not three. There is always one: the hub is asked for its list of computers all the time.
 */
export const connectionsTo = ({ protocol }: URL): PlainAgent => (/^(https|wss):$/.test(protocol) ? safe : plain);

/** Closes those that wait to be used. Once the link broke they may be as dead, and whoever takes one waits for nothing. */
export function closeWaiting(): void {
	for (const { freeSockets } of [plain, safe])
		for (const socket of Object.values(freeSockets).flat()) socket?.destroy();
}

export async function askHub<T>(hub: string, request: HubRequest<T>, signal?: AbortSignal): Promise<HubAnswer<T>> {
	const timeout = AbortSignal.timeout(request.upload === undefined ? ANSWER_MS : UPLOAD_MS);
	const url = new URL(request.path, hub);
	try {
		const sent = (url.protocol === "https:" ? safeRequest : plainRequest)(url, {
			method: request.method,
			agent: connectionsTo(url),
			headers: {
				...(request.secret === undefined ? {} : { authorization: `Bearer ${request.secret}` }),
				...(request.body === undefined ? {} : { "content-type": "application/json" }),
			},
			signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
		});
		const answered = new Promise<IncomingMessage>((resolve, reject) =>
			sent.on("response", resolve).on("error", reject),
		);
		const { upload, body } = request;
		if (upload === undefined) sent.end(body === undefined ? undefined : JSON.stringify(body));
		const [response] = await Promise.all([answered, upload && pipeline(Readable.from(upload), sent)]);
		const text = await bounded(response);
		// One that leads elsewhere isn't followed: the secret goes to the address the owner typed and nowhere else.
		const status = response.statusCode ?? 0;
		const ok = status >= 200 && status < 300;
		const value = ok && text !== undefined ? parsed(text === "" ? "null" : text, request.answers) : undefined;
		return value === undefined ? { kind: "refused", status } : { kind: "answer", value };
	} catch {
		return { kind: "unreachable" };
	}
}

/** The body as text, `undefined` when it is longer than any answer of a hub. */
async function bounded(response: IncomingMessage): Promise<string | undefined> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response) {
		size += chunk.byteLength;
		if (size > ANSWER_MAX_BYTES) return undefined;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** For an answer without a body. */
export const nothing: Check<null> = (value): value is null => value === null;

/**
 * The origin in what someone typed as a hub's address, or `undefined`. `https://` may be left out. Plain http is for
 * this computer alone: the secret would cross the network readable.
 */
export function hubOrigin(typed: string): string | undefined {
	const text = typed.trim();
	const full = text.includes("://") ? text : `https://${text}`;
	if (text === "" || !URL.canParse(full)) return undefined;
	const url = new URL(full);
	const plain = url.username === "" && url.password === "";
	const safe = url.protocol === "https:" || (url.protocol === "http:" && isThisComputer(url.hostname));
	return plain && safe ? url.origin : undefined;
}

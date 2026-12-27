// The pages at their own addresses. A public one is for anyone, a private one for the signed-in owner, who comes in as
// at a Pi (`door/`).
//
// Its scripts are an agent's, at an address that browsers take for a relative of the hub and the Pis. They reach
// neither: those answer only their own pages (`core/sender.ts`), and no cookie of theirs comes here.

import { createReadStream } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import { RandomLabel } from "@gangway/protocol";
import { type Answer, redirect, refusal } from "../../core/answer.ts";
import type { Site } from "../../core/feature.ts";
import { note } from "../../core/note.ts";
import { isPageLoad } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import { write, writeHead } from "../../core/write.ts";
import type { Door } from "../door/door.ts";
import type { Bundles } from "./bundles.ts";
import type { Page, PageFile, Pages } from "./pages.ts";
import { findFile, partOf, typeOf } from "./rules.ts";

/** What every answer at a page's address says. */
const HEADERS: Answer["headers"] = [
	// It is for whoever has the link, and for nobody who searches.
	["x-robots-tag", "noindex, nofollow"],
	// Asked for again each time, and kept by no cache in between: a page is gone when it is deleted.
	["cache-control", "private, no-cache"],
];

/** Scripts and pictures from elsewhere are allowed, being shown on another site is not. */
const POLICY = "frame-ancestors 'self'";

/** All pages together. Each is an open file, and strangers can ask for as many as they like. */
const OPEN_MAX = 256;
/** A reader who takes nothing for this long is let go. */
const STALLED_MS = 60_000;

type Parts = {
	readonly settings: Settings;
	readonly pages: Pages;
	readonly bundles: Bundles;
	readonly door: Door;
};

/** An answer under way, and whether its reader may still have it. */
type Open = { readonly stands: () => boolean; readonly response: ServerResponse };

export class PageSite implements Site {
	readonly #settings: Settings;
	readonly #pages: Pages;
	readonly #bundles: Bundles;
	readonly #door: Door;
	readonly #open = new Set<Open>();

	constructor({ settings, pages, bundles, door }: Parts) {
		this.#settings = settings;
		this.#pages = pages;
		this.#bundles = bundles;
		this.#door = door;
	}

	/** A random address stays a page's: whoever has the link is told that it is gone, and not asked to sign in. */
	readonly has: Site["has"] = (label) => RandomLabel(label) || this.#pages.byId(label) !== undefined;

	/** Asked of a public page too: it may have been private a moment ago. */
	readonly guarded: Site["guarded"] = (label) =>
		this.#pages.byId(label) && { mayOpen: ({ owner }) => owner, arriveAt: (to) => to };

	readonly request: Site["request"] = (label, request, response) => {
		const answer = this.#answer(label, request, response);
		if (answer === undefined) return;
		const own = new Set(answer.headers.map(([name]) => name));
		const headers = [...answer.headers, ...HEADERS.filter(([name]) => !own.has(name))];
		write(response, { ...answer, headers }, this.#settings);
	};

	readonly upgrade: Site["upgrade"] = (_label, { refuse }) => refuse(404);

	/** Ends what someone is still reading of a page that is gone or no longer theirs to read. */
	recheck(): void {
		for (const { stands, response } of this.#open) if (!stands()) response.destroy();
	}

	/** What to answer with, unless a file is on its way already. */
	#answer(label: string, request: IncomingMessage, response: ServerResponse): Answer | undefined {
		const nothing = () =>
			isPageLoad(request)
				? note({ title: "No page here", text: "It was deleted, or the link is incomplete." }, 404)
				: refusal(404, "not_found");
		// A service worker would go on showing a page that is deleted.
		if (request.headers["service-worker"] !== undefined) return nothing();
		const page = this.#pages.byId(label);
		if (page === undefined) return nothing();
		let stands = () => this.#pages.byId(page.id)?.public === true;
		if (!page.public) {
			const entered = this.#door.enter(label, request);
			if ("status" in entered) return entered;
			stands = entered.stands;
		}
		if (request.method !== "GET" && request.method !== "HEAD") return refusal(405, "not_found");
		const { pathname, search } = new URL(request.url ?? "/", this.#settings.hub);
		const found = findFile(pathname, (path) => this.#pages.file(page.id, path));
		if (found === undefined) return nothing();
		if (found.kind === "folder") return redirect(found.path + search);
		return this.#send(page, found.file, stands, request, response);
	}

	#send(
		page: Page,
		file: PageFile,
		stands: () => boolean,
		request: IncomingMessage,
		response: ServerResponse,
	): Answer | undefined {
		// A bundle never changes, so where a file is in it names the bytes.
		const tag = `"${page.bundle}-${file.start}"`;
		const headers: Answer["headers"] = [
			...HEADERS,
			["content-type", typeOf(file.path)],
			["content-security-policy", POLICY],
			["accept-ranges", "bytes"],
			["etag", tag],
		];
		const { "if-none-match": known, "if-range": same, range } = request.headers;
		if (known?.includes(tag)) {
			writeHead(response, { status: 304, headers, length: file.size }, this.#settings);
			response.end();
			return undefined;
		}
		// The rest of a file that was replaced meanwhile doesn't fit its beginning.
		const part = partOf(same === undefined || same === tag ? range : undefined, file.size);
		if (part === undefined)
			return { status: 416, headers: [...HEADERS, ["content-range", `bytes */${file.size}`]], body: "" };
		const { start, length, whole } = part;
		const isEmpty = request.method === "HEAD" || length === 0;
		if (!isEmpty && this.#open.size >= OPEN_MAX) return refusal(503, "busy");
		const bundle = isEmpty ? undefined : this.#bundles.open(page.bundle);
		const range206 = `bytes ${start}-${start + length - 1}/${file.size}`;
		writeHead(
			response,
			{
				status: whole ? 200 : 206,
				headers: whole ? headers : [...headers, ["content-range", range206]],
				length,
			},
			this.#settings,
		);
		if (bundle === undefined) {
			response.end();
			return undefined;
		}
		const open: Open = { stands, response };
		this.#open.add(open);
		response.setTimeout(STALLED_MS, () => response.destroy());
		const from = file.start + start;
		pipeline(createReadStream("", { fd: bundle, start: from, end: from + length - 1 }), response, () => {
			this.#open.delete(open);
		});
		return undefined;
	}
}

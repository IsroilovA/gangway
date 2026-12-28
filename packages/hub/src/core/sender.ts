// Which page sent a request, as its browser says. Every Pi's address and the hub's are one site to a browser, so it
// sends their `SameSite` cookies along with what any of them asks of another. Each request is judged by its sender.
//
// A page can't forge these headers. A program that is no browser can, but it has no cookies of anyone's either.

import type { IncomingHttpHeaders } from "node:http";

/** Of a request, as Node has it. */
export type Sent = { readonly method?: string | undefined; readonly headers: IncomingHttpHeaders };

/**
 * Where a page that is asked for shows: in a tab, or in a frame. `undefined`: it is no page load. One that went through
 * the address's own service worker no longer says what it is for (`empty`).
 */
export function loadsInto({ method, headers }: Sent): "tab" | "frame" | undefined {
	const mode = headers["sec-fetch-mode"];
	if (method !== "GET") return undefined;
	if (mode === undefined) return headers.accept?.includes("text/html") ? "tab" : undefined;
	if (mode !== "navigate") return undefined;
	const dest = headers["sec-fetch-dest"] as string | undefined;
	if (dest === "iframe") return "frame";
	return dest === undefined || dest === "document" || dest === "empty" ? "tab" : undefined;
}

/** A page being loaded into a tab: the one thing any site may do to another by a link. */
export const isPageLoad = (sent: Sent): boolean => loadsInto(sent) === "tab";

/**
 * Whether a request with a person's cookie may be answered at `origin`: from its own pages, or a page being loaded.
 * `framed`: the hub shows this address in its frame. The request doesn't say whose frame it is, so it may be another
 * Pi's, as any link may be. The answer does, and the browser shows it in no other (`frame-ancestors`).
 */
export function isFromOwnPage(sent: Sent, origin: string, framed = false): boolean {
	const from = sent.headers.origin;
	if (from !== undefined && from !== origin) return false;
	// Browsers name the origin of everything that is no plain read. Without one, it could be any page.
	if (sent.method !== "GET" && sent.method !== "HEAD" && from === undefined) return false;
	const site = sent.headers["sec-fetch-site"];
	if (site === undefined || site === "same-origin" || site === "none") return true;
	return isPageLoad(sent) || (framed && site === "same-site" && loadsInto(sent) === "frame");
}

/** Whether a page of `origin` says that it sent a request. A program says nothing, and neither does a very old browser. */
export const saysOwnPage = ({ headers }: Sent, origin: string): boolean =>
	headers.origin === origin || headers["sec-fetch-site"] === "same-origin";

/** Whether a WebSocket may be opened at `origin`. Browsers always name the page, and no other rule stops them. */
export function isOwnSocket(headers: IncomingHttpHeaders, origin: string): boolean {
	return headers.origin === origin;
}

/** Whether a page may end this browser's visit at its address: only the address's own pages, or the person. */
export function mayLeave(headers: IncomingHttpHeaders): boolean {
	const site = headers["sec-fetch-site"];
	return site === undefined || site === "same-origin" || site === "none";
}

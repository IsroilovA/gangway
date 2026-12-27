// Which page sent a request, as its browser says. Every Pi's address and the hub's are one site to a browser, so it
// sends their `SameSite` cookies along with what any of them asks of another. Each request is judged by its sender.
//
// A page can't forge these headers. A program that is no browser can, but it has no cookies of anyone's either.

import type { IncomingHttpHeaders } from "node:http";

type Sent = { readonly method: string; readonly headers: IncomingHttpHeaders };

/**
 * A page being loaded into a tab: the one thing any site may do to another by a link. Never into a frame. A page load
 * that went through the address's own service worker, which Pi has, no longer says what it is for (`empty`).
 */
export function isPageLoad({ method, headers }: Sent): boolean {
	const mode = headers["sec-fetch-mode"];
	if (method !== "GET") return false;
	if (mode === undefined) return headers.accept?.includes("text/html") ?? false;
	return (
		mode === "navigate" && ["document", "empty", undefined].includes(headers["sec-fetch-dest"] as string | undefined)
	);
}

/** Whether a request with a person's cookie may be answered at `origin`: from its own pages, or a page being loaded. */
export function isFromOwnPage(sent: Sent, origin: string): boolean {
	const from = sent.headers.origin;
	if (from !== undefined && from !== origin) return false;
	// Browsers name the origin of everything that is no plain read. Without one, it could be any page.
	if (sent.method !== "GET" && sent.method !== "HEAD" && from === undefined) return false;
	const site = sent.headers["sec-fetch-site"];
	return site === undefined || site === "same-origin" || site === "none" || isPageLoad(sent);
}

/** Whether a WebSocket may be opened at `origin`. Browsers always name the page, and no other rule stops them. */
export function isOwnSocket(headers: IncomingHttpHeaders, origin: string): boolean {
	return headers.origin === origin;
}

/** Whether a page may end this browser's visit at its address: only the address's own pages, or the person. */
export function mayLeave(headers: IncomingHttpHeaders): boolean {
	const site = headers["sec-fetch-site"];
	return site === undefined || site === "same-origin" || site === "none";
}

// Publishing as a host does it, also as one never would.

import { type PageInfo, pagePath, pagesPath } from "@gangway/protocol";
import { Browser, type Page } from "./browser.ts";
import type { TestHub } from "./hub.ts";
import type { ScriptedHost } from "./scripted-host.ts";

type Files = Readonly<Record<string, string>>;
type Sent = {
	readonly title?: unknown;
	readonly public?: unknown;
	readonly name?: unknown;
	readonly files?: Files;
	readonly page?: string;
};

/** A page's upload: `files` by path. */
export function uploadOf({ title = "A page", files = { "index.html": "<h1>hello</h1>" }, ...more }: Sent): string {
	const listed = Object.entries(files).map(([path, text]) => ({ path, size: Buffer.byteLength(text) }));
	return `${JSON.stringify({ title, public: more.public, name: more.name, files: listed })}\n${Object.values(files).join("")}`;
}

/** Any request of `host` below its own path. */
export const asHost = (hub: TestHub, host: ScriptedHost, method: string, path: string, body = ""): Promise<Page> =>
	new Browser(hub.port).ask(hub.settings.hub + path, {
		method,
		headers: { authorization: `Bearer ${host.secret}` },
		body,
	});

/** Sends an upload of `host` as it is. */
export const sendPage = (hub: TestHub, host: ScriptedHost, body: string, page?: string): Promise<Page> =>
	page === undefined
		? asHost(hub, host, "POST", pagesPath(host.id), body)
		: asHost(hub, host, "PUT", pagePath(host.id, page), body);

export async function publish(hub: TestHub, host: ScriptedHost, sent: Sent = {}): Promise<PageInfo> {
	const answer = await sendPage(hub, host, uploadOf(sent), sent.page);
	if (answer.status !== (sent.page === undefined ? 201 : 200)) throw new Error(`${answer.status} ${answer.body}`);
	return JSON.parse(answer.body);
}

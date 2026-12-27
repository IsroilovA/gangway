// A browser as far as the hub can tell: one cookie jar per address, the headers a browser adds, and redirects followed
// one by one. Every name leads to the same local port.

import { randomUUID } from "node:crypto";
import { type IncomingHttpHeaders, type IncomingMessage, request } from "node:http";
import { WebSocket } from "ws";

export const ADDRESS_HEADER = "x-test-address";

export type Page = {
	readonly url: string;
	readonly status: number;
	readonly headers: IncomingHttpHeaders;
	readonly body: string;
};

type Asking = {
	readonly method?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly body?: string;
};

export class Browser {
	/** By host, then by name. */
	readonly cookies = new Map<string, Map<string, string>>();
	readonly #port: number;
	/** Each is somewhere else on the internet, as the proxy in front says. */
	readonly #address: string;

	/** `port`: where the hub listens. */
	constructor(port: number, address: string = randomUUID()) {
		this.#port = port;
		this.#address = address;
	}

	/** Loads a page as a person does who typed its address, or as `headers` say, and follows it to its end. */
	async load(url: string, headers: Readonly<Record<string, string>> = {}): Promise<Page> {
		let page = await this.ask(url, { headers: { ...NAVIGATION, ...headers } });
		for (let hops = 0; page.headers.location !== undefined; hops++) {
			if (hops > 10) throw new Error(`going in circles at ${page.url}`);
			const next = new URL(page.headers.location, page.url).href;
			page = await this.ask(next, { headers: { ...NAVIGATION, ...headers } });
		}
		return page;
	}

	/** One request of a page at the same address. */
	async ask(url: string, asking: Asking = {}): Promise<Page> {
		const response = await this.open(url, asking);
		const chunks: Buffer[] = [];
		for await (const chunk of response) chunks.push(chunk);
		return {
			url,
			status: response.statusCode ?? 0,
			headers: response.headers,
			body: Buffer.concat(chunks).toString("utf8"),
		};
	}

	/** As `ask`, with the answer's body still to be read. */
	open(url: string, asking: Asking = {}): Promise<IncomingMessage> {
		const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
		const sent = this.start(url, asking);
		sent.on("response", resolve);
		sent.on("error", reject);
		sent.end(asking.body);
		return promise;
	}

	/** A request whose body is still to be sent. */
	start(url: string, { method = "GET", headers = {} }: Asking = {}) {
		const { host, origin, pathname, search, hostname, port } = new URL(url);
		const jar = this.cookies.get(host) ?? new Map<string, string>();
		const sent = request({
			// A kept connection may be closed just as the next request takes it.
			agent: false,
			host: hostname === "127.0.0.1" ? hostname : "127.0.0.1",
			port: hostname === "127.0.0.1" ? port : this.#port,
			method,
			path: pathname + search,
			headers: {
				host,
				// As browsers say it, although each request here has a connection of its own.
				connection: "keep-alive",
				[ADDRESS_HEADER]: this.#address,
				...(method === "GET" ? {} : { origin }),
				...(jar.size === 0 ? {} : { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") }),
				...headers,
			},
		});
		// It may be answered, and hung up on, while its body is still on the way. Who waits for the answer hears of both.
		sent.on("error", () => {});
		sent.on("response", (response) => {
			for (const cookie of response.headers["set-cookie"] ?? []) {
				const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
				if (value === "" || /max-age=0/i.test(cookie)) jar.delete(name);
				else jar.set(name, value);
			}
			this.cookies.set(host, jar);
		});
		return sent;
	}

	/** A WebSocket of a page at `url`'s origin, or at `from`. */
	socket(url: string, protocols: string[] = [], from = new URL(url).origin): WebSocket {
		const { host, pathname, search } = new URL(url);
		const jar = this.cookies.get(host) ?? new Map<string, string>();
		return new WebSocket(`ws://127.0.0.1:${this.#port}${pathname}${search}`, protocols, {
			headers: { host, origin: from, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") },
		});
	}
}

const NAVIGATION = { accept: "text/html", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };

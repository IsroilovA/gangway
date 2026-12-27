// A request for a dev server on this computer, and its answer. The program is asked as if it were opened here, at
// `localhost`, as pi-env asks one on a machine: most answer nothing else.

import type { ChannelOpen, Headers } from "../../protocol/index.ts";
import type { ChannelLink } from "./channel.ts";
import { keptHeaders } from "./headers.ts";

/** The port of a dev server by the hub's name for it, while it is forwarded. */
export type ForwardedPort = (forward: string) => number | undefined;

/** The browser's headers as the program at `local` gets them. */
export function programHeaders(
	{ request, public_origin }: Pick<ChannelOpen, "request" | "public_origin">,
	local: string,
): [string, string][] {
	const { host, protocol } = new URL(public_origin);
	return [
		["host", local],
		...keptHeaders(request.headers).map(([name, value]): [string, string] => [
			name,
			name === "origin" && value === public_origin ? `http://${local}` : value,
		]),
		["x-forwarded-host", host],
		["x-forwarded-proto", protocol.slice(0, -1)],
	];
}

/** Its answer's headers. One that leads on to its own local address leads to the public one. */
export function programAnswer(headers: Headers, origin: string, port: number): Headers {
	const local = new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${port}(?=$|[/?#])`);
	return headers.map(([name, value]) =>
		name.toLowerCase() === "location" ? ([name, value.replace(local, origin)] as const) : ([name, value] as const),
	);
}

/** What is said in a dev server's place. */
export function plainAnswer(link: ChannelLink, status: number, text: string): void {
	link.say({ type: "response", status, headers: [["content-type", "text/plain; charset=utf-8"]] });
	link.data(Buffer.from(`${text}\n`));
	link.end();
	link.finished();
}

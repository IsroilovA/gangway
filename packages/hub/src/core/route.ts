// Routes at the hub's own address. Each declares who may use it, what body it takes and how often it may be tried, and
// its handler gets exactly what that says. One without an access doesn't compile.

import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { Duplex, Readable } from "node:stream";
import type { Check } from "@gangway/protocol";
import type { Access, Granted } from "./access.ts";
import type { Answer } from "./answer.ts";
import type { Limit } from "./attempts.ts";

/** The names in a path: `/v1/servers/:host/channels/:channel` has `host` and `channel`. */
type Names<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
	? Name | Names<Rest>
	: P extends `${string}:${infer Name}`
		? Name
		: never;

type Asked<A extends Access, P extends string> = Granted[A] & {
	readonly params: Readonly<Record<Names<P>, string>>;
	readonly query: URLSearchParams;
	readonly headers: IncomingHttpHeaders;
};

type RouteSpec<A extends Access, P extends string, B> = {
	readonly method: "GET" | "POST" | "PUT" | "DELETE";
	readonly path: P;
	readonly access: A;
	/** What the JSON body must be, or `stream`: the handler reads and bounds it. Without it, the route takes none. */
	readonly body?: Check<B> | "stream";
	/** How the body is written, when it isn't JSON. A form's values are all texts. */
	readonly encoding?: "form";
	/** How often one address may try. */
	readonly limit?: Limit;
	/** What it answers beyond the limit, where that isn't just a refusal. */
	readonly beyond?: Answer;
	/** For someone who isn't signed in and loads it as a page, where that isn't just the way to the sign-in. */
	readonly signedOut?: (ask: { readonly query: URLSearchParams }) => Answer | undefined;
	/** Part of the way into what the hub's frame shows. All else of the hub's that is asked for in there leaves it. */
	readonly framed?: true;
	/** A list of a page: that is told when it would get another answer (`changes.ts`). It asks for nothing but itself. */
	readonly watched?: true;
	readonly handle: (ask: Asked<A, P> & { readonly body: B }) => Answer | Promise<Answer>;
};

export type Route = RouteSpec<Access, string, unknown>;

/** The front door hands a handler what its declaration says, which this one cast stands for. */
export const route = <A extends Access, const P extends string, B = undefined>(spec: RouteSpec<A, P, B>): Route =>
	spec as unknown as Route;

/** As `route`, for a large body, which the handler gets as it arrives. */
export const uploadRoute = <A extends Access, const P extends string>(
	spec: Omit<RouteSpec<A, P, Readable>, "body">,
): Route => route<A, P, Readable>({ ...spec, body: "stream" } as RouteSpec<A, P, Readable>);

/** A WebSocket asked for: the handler takes it over or refuses it. */
export type Upgrade = {
	readonly request: IncomingMessage;
	readonly socket: Duplex;
	readonly head: Buffer;
	readonly refuse: (status: number) => void;
};

/** A host's alone: no page of the hub opens one, so none has to say where it is from. */
type SocketRouteSpec<P extends string> = {
	readonly path: P;
	readonly access: "host" | "pi";
	readonly limit?: Limit;
	readonly handle: (ask: Asked<"host", P>, upgrade: Upgrade) => void | Promise<void>;
};

export type SocketRoute = SocketRouteSpec<string>;

/** As `route`, for WebSockets. */
export const socketRoute = <const P extends string>(spec: SocketRouteSpec<P>): SocketRoute =>
	spec as unknown as SocketRoute;

/** The parameters of `path` when it is `pattern`, else `undefined`. */
export function matched(pattern: string, path: string): Record<string, string> | undefined {
	const want = pattern.split("/");
	const have = path.split("/");
	if (want.length !== have.length) return undefined;
	const params: Record<string, string> = {};
	for (const [at, part] of want.entries()) {
		const given = have[at] ?? "";
		if (part.startsWith(":") && /^[\w.-]{1,128}$/.test(given)) params[part.slice(1)] = given;
		else if (part !== given) return undefined;
	}
	return params;
}

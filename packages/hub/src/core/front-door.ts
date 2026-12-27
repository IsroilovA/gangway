// The one place every request comes in. It finds what an address belongs to, checks who asks and from which page, and
// writes the answer. Features only declare what they answer.

import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { type Duplex, pipeline, Readable } from "node:stream";
import { parsed } from "@gangway/protocol";
import { type Access, type Caller, judge, type Person } from "./access.ts";
import { type Answer, outOfFrame, redirect, refusal } from "./answer.ts";
import { Attempts } from "./attempts.ts";
import { readBody } from "./body.ts";
import type { Feature } from "./feature.ts";
import type { Log } from "./log.ts";
import { addressOf, type Place, placeOf } from "./places.ts";
import { matched, type Route, type SocketRoute, type Upgrade } from "./route.ts";
import { isFromOwnPage, isOwnSocket, isPageLoad, loadsInto } from "./sender.ts";
import type { Settings } from "./settings.ts";
import { refuseUpgrade } from "./upgrade.ts";
import { visitorOf } from "./visitor.ts";

/** How the front door learns who asks. */
export type Identify = {
	/** Who is signed in, with cookies that keep them so. */
	readonly person: (
		headers: IncomingHttpHeaders,
	) => Promise<{ readonly person: Person; readonly cookies: readonly string[] } | undefined>;
	/** The host whose secret this is. */
	readonly host: (secret: string) => Caller["host"];
};

type Parts = {
	readonly settings: Settings;
	readonly features: readonly Feature[];
	readonly identify: Identify;
	readonly log: Log;
};

/** Where someone who isn't signed in goes, and comes back from to `next`. */
export const signInPage = (next: string): string => `/sign-in?${new URLSearchParams({ next })}`;

const NO_ONE = { person: undefined, cookies: [] } as const;

export function createFrontDoor({ settings, features, identify, log }: Parts): Server {
	const routes = features.flatMap((feature) => feature.routes ?? []);
	const sockets = features.flatMap((feature) => feature.sockets ?? []);
	const sites = new Map(features.flatMap(({ site }) => (site === undefined ? [] : [[site.family, site] as const])));
	const attempts = new Map(
		[...routes, ...sockets].flatMap((route) =>
			route.limit === undefined ? [] : [[route, new Attempts(route.limit)] as const],
		),
	);

	/** Asked once the access was judged, and counted for the host by its id: no stranger uses up another's tries. */
	const mayTry = (route: Route | SocketRoute, request: IncomingMessage, host: string | undefined): boolean =>
		attempts.get(route)?.take(host ?? visitorOf(request, settings), Date.now()) ?? true;

	/** Who asks. Only a route that isn't for everyone wants to know. */
	const callerOf = async (access: Access, headers: IncomingHttpHeaders) => {
		if (access === "public") return { ...NO_ONE, host: undefined };
		if (access === "host" || access === "pi") {
			const secret = /^Bearer ([\w-]{1,200})$/.exec(headers.authorization ?? "")?.[1];
			return { ...NO_ONE, host: secret === undefined ? undefined : identify.host(secret) };
		}
		return { ...((await identify.person(headers)) ?? NO_ONE), host: undefined };
	};

	const answerHub = async (request: IncomingMessage): Promise<Answer> => {
		const url = new URL(request.url ?? "/", settings.hub);
		const here = routes.flatMap((route) => {
			const params = matched(route.path, url.pathname);
			return params === undefined ? [] : [{ route, params }];
		});
		const found = here.find(({ route }) => route.method === request.method);
		const framed = loadsInto({ method: request.method ?? "", headers: request.headers }) === "frame";
		if (framed && found?.route.framed !== true) return outOfFrame;
		if (found === undefined) {
			// Someone who mistyped an address, or followed an old one, gets to the start.
			if (here.length === 0 && isPageLoad({ method: request.method ?? "", headers: request.headers }))
				return redirect("/");
			return refusal(here.length > 0 ? 405 : 404, "not_found");
		}
		const { route, params } = found;
		if (!maySend(route, request, settings.hub)) return refusal(403, "wrong_page");
		const { cookies, ...caller } = await callerOf(route.access, request.headers);
		const verdict = judge(route.access, caller, params.host);
		if (verdict !== "allow") {
			if (framed) return outOfFrame;
			const loads = isPageLoad({ method: route.method, headers: request.headers });
			// A page of the owner's leads a guest to their own.
			if (verdict === "forbidden") return loads ? redirect("/") : refusal(403, "forbidden");
			return loads ? redirect(signInPage(url.pathname + url.search)) : refusal(401, "signed_out");
		}
		if (!mayTry(route, request, caller.host?.id)) return route.beyond ?? refusal(429, "too_many_attempts");

		let body: unknown;
		if (route.body === "stream") body = request;
		else if (route.body !== undefined) {
			const source = await readBody(request);
			if (typeof source === "number") return refusal(source, "bad_request");
			body = parsed(
				route.encoding === "form" ? JSON.stringify(Object.fromEntries(new URLSearchParams(source))) : source,
				route.body,
			);
			if (body === undefined) return refusal(400, "bad_request");
		}
		const ask = { ...caller, host: caller.host?.id, params, body, query: url.searchParams, headers: request.headers };
		// `judge` allowed it, so what the route's access grants is there.
		const answer = await route.handle(ask as Parameters<Route["handle"]>[0]);
		const kept = cookies.map((cookie) => ["set-cookie", cookie] as const);
		return { ...answer, headers: [...answer.headers, ...kept] };
	};

	const answerAnywhere = async (place: Place | undefined, request: IncomingMessage, response: ServerResponse) => {
		if (!isUrl(request.url)) return write(response, refusal(400, "bad_request"), settings);
		if (place?.kind === "site") {
			const site = sites.get(place.family);
			if (site !== undefined) return site.request(place.label, request, response);
		}
		const answer = place?.kind === "hub" ? await answerHub(request) : refusal(404, "not_found");
		write(response, answer, settings);
	};

	const server = createServer({ keepAlive: true, keepAliveInitialDelay: 30_000 }, (request, response) => {
		answerAnywhere(placeOf(settings, request.headers.host), request, response).catch((error: unknown) => {
			log.failed(`answering ${request.method}`, error);
			if (response.headersSent) response.destroy();
			else write(response, refusal(500, "failed"), settings);
		});
	});
	// A large upload may take hours. Small bodies have a limit of their own (`readBody`).
	server.requestTimeout = 0;
	// Node's five seconds are shorter than a person reads. And longer than the 90 of cloudflared: a proxy that uses a
	// connection just as the hub closes it has no answer for its visitor.
	server.keepAliveTimeout = 120_000;

	const openHub = async (upgrade: Upgrade) => {
		const { request, refuse } = upgrade;
		const url = new URL(request.url ?? "/", settings.hub);
		for (const route of sockets) {
			const params = matched(route.path, url.pathname);
			if (params === undefined) continue;
			const caller = await callerOf(route.access, request.headers);
			const verdict = judge(route.access, caller, params.host);
			if (verdict !== "allow" || caller.host === undefined) return refuse(verdict === "sign-in" ? 401 : 403);
			const host = caller.host.id;
			if (!mayTry(route, request, host)) return refuse(429);
			return route.handle({ host, params, query: url.searchParams, headers: request.headers }, upgrade);
		}
		refuse(404);
	};

	const openAnywhere = async (place: Place | undefined, upgrade: Upgrade) => {
		if (!isUrl(upgrade.request.url)) return upgrade.refuse(400);
		if (place?.kind === "site") {
			if (!isOwnSocket(upgrade.request.headers, addressOf(settings, place.label))) return upgrade.refuse(403);
			const site = sites.get(place.family);
			if (site !== undefined) return site.upgrade(place.label, upgrade);
		}
		if (place?.kind !== "hub") return upgrade.refuse(404);
		await openHub(upgrade);
	};

	server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		socket.on("error", () => socket.destroy());
		const refuse = (status: number) => refuseUpgrade(socket, status);
		if (request.method !== "GET" || request.headers.upgrade?.toLowerCase() !== "websocket") return refuse(400);
		openAnywhere(placeOf(settings, request.headers.host), { request, socket, head, refuse }).catch(
			(error: unknown) => {
				log.failed("opening a WebSocket", error);
				refuse(500);
			},
		);
	});
	return server;
}

/** Whether a request asks for a path here, and not for something `new URL` would throw at. */
const isUrl = (url: string | undefined): boolean => url?.startsWith("/") === true && URL.canParse(url, "http://hub");

/**
 * Whether the page that sent a request may use `route`. A host sends no page's request: its secret says all. Programs
 * without a page may use public routes, as a Pi does to be connected.
 */
function maySend(route: Route, request: IncomingMessage, hub: string): boolean {
	const sent = { method: route.method, headers: request.headers };
	if (route.access === "host" || route.access === "pi") return true;
	if (route.access === "public" && request.headers.origin === undefined)
		return isFromOwnPage({ ...sent, method: "GET" }, hub);
	return isFromOwnPage(sent, hub, route.framed);
}

/** The hub's pages run only its own code, in no frame. */
export const PAGE_POLICY =
	"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** What an answer of the hub's own says, unless it says otherwise. */
const SAFE_HEADERS: readonly (readonly [string, string])[] = [
	["content-security-policy", PAGE_POLICY],
	["cross-origin-opener-policy", "same-origin"],
	["cross-origin-resource-policy", "same-origin"],
	["referrer-policy", "same-origin"],
	["x-content-type-options", "nosniff"],
];

export function write(response: ServerResponse, answer: Answer, settings: Pick<Settings, "hub">): void {
	if (answer.body instanceof Readable) {
		writeHead(response, answer, settings);
		// It ends with the response, also with one that is over already.
		return void pipeline(answer.body, response, () => {});
	}
	if (response.destroyed) return;
	// Bytes are sent as they are, never a copy: it would stay for as long as a browser takes to read it.
	const body = typeof answer.body === "string" ? Buffer.from(answer.body) : answer.body;
	writeHead(response, { ...answer, length: body.byteLength }, settings);
	response.end(response.req.method === "HEAD" ? undefined : body);
}

/** The start of an answer whose body its writer sends: `length` bytes, if that is known. */
export function writeHead(
	response: ServerResponse,
	{ status, headers: given, length }: Pick<Answer, "status" | "headers"> & { readonly length?: number },
	{ hub }: Pick<Settings, "hub">,
): void {
	const own = new Set(given.map(([name]) => name));
	const headers = [
		...SAFE_HEADERS.filter(([name]) => !own.has(name)),
		...given,
		...(length === undefined ? [] : [["content-length", String(length)] as const]),
	];
	if (hub.startsWith("https:")) headers.push(["strict-transport-security", "max-age=31536000"]);
	// A body that wasn't read to its end would be taken for the next request.
	if (!response.req.complete) headers.push(["connection", "close"]);
	response.writeHead(status, headers.flat());
}

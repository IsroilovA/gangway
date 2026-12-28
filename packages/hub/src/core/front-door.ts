// The one place every request comes in. It finds what an address belongs to, and checks who asks and from which page.
// Features only declare what they answer.

import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import { parsed } from "@gangway/protocol";
import { type Access, type Caller, judge, type Person } from "./access.ts";
import { type Answer, outOfFrame, redirect, refusal, withCookies } from "./answer.ts";
import { Attempts } from "./attempts.ts";
import { readBody } from "./body.ts";
import { signInPage } from "./contract.ts";
import type { Feature, Site } from "./feature.ts";
import type { Log } from "./log.ts";
import { addressOf, type Place, placeOf } from "./places.ts";
import { matched, type Route, type SocketRoute, type Upgrade } from "./route.ts";
import { isFromOwnPage, isOwnSocket, isPageLoad, loadsInto } from "./sender.ts";
import type { Settings } from "./settings.ts";
import { refuseUpgrade } from "./upgrade.ts";
import { visitorOf } from "./visitor.ts";
import { write } from "./write.ts";

/** How the front door learns who asks. */
export type Identify = {
	/** Who is signed in, with cookies that keep them so. */
	readonly person: (
		headers: IncomingHttpHeaders,
	) => Promise<{ readonly person: Person; readonly cookies: readonly string[] } | undefined>;
	/** Whether this browser came with a sign-in that is over: ended, run out, or just replaced by another. */
	readonly isOver: (headers: IncomingHttpHeaders) => Promise<boolean>;
	/** The host whose secret this is. */
	readonly host: (secret: string) => Caller["host"];
};

type Parts = {
	readonly settings: Settings;
	readonly features: readonly Feature[];
	/** Who answers at an address below the domain. */
	readonly siteAt: (label: string) => Site;
	readonly identify: Identify;
	readonly log: Log;
};

/** All that the hub's pages keep in a browser, but no cookie: service workers with their subscriptions, and what was open. */
const CLEARS = ["clear-site-data", '"storage"'] as const;

const NO_ONE = { person: undefined, cookies: [] } as const;

export function createFrontDoor({ settings, features, siteAt, identify, log }: Parts): Server {
	const routes = features.flatMap((feature) => feature.routes ?? []);
	const sockets = features.flatMap((feature) => feature.sockets ?? []);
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
		const framed = loadsInto(request) === "frame";
		if (framed && found?.route.framed !== true) return outOfFrame;
		if (found === undefined) {
			// Someone who mistyped an address, or followed an old one, gets to the start.
			if (here.length === 0 && isPageLoad(request)) return redirect("/");
			return refusal(here.length > 0 ? 405 : 404, "not_found");
		}
		const { route, params } = found;
		if (!maySend(route, request, settings.hub)) return refusal(403, "wrong_page");
		const { cookies, ...caller } = await callerOf(route.access, request.headers);
		const verdict = judge(route.access, caller, params.host);
		if (verdict !== "allow") {
			if (framed) return outOfFrame;
			const loads = isPageLoad(request);
			// A page of the owner's leads a guest to their own.
			if (verdict === "forbidden") return loads ? redirect("/") : refusal(403, "forbidden");
			if (!loads) return refusal(401, "signed_out");
			return route.signedOut?.({ query: url.searchParams }) ?? redirect(signInPage(url.pathname + url.search));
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
		return withCookies(answer, cookies);
	};

	/**
	 * With a sign-in that is over, the next page takes along what was kept for that person: whoever has this browser next
	 * gets nobody's notifications. Here and for all ways a sign-in ends, since most of them end it elsewhere.
	 */
	const answerPage = async (request: IncomingMessage): Promise<Answer> => {
		const answer = await answerHub(request);
		if (!isPageLoad(request) || !(await identify.isOver(request.headers))) return answer;
		return { ...answer, headers: [...answer.headers, CLEARS] };
	};

	const answerAnywhere = async (place: Place | undefined, request: IncomingMessage, response: ServerResponse) => {
		if (!isUrl(request.url)) return write(response, refusal(400, "bad_request"), settings);
		if (place?.kind === "site") return siteAt(place.label).request(place.label, request, response);
		const answer = place?.kind === "hub" ? await answerPage(request) : refusal(404, "not_found");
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
			return siteAt(place.label).upgrade(place.label, upgrade);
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
	if (route.access === "host" || route.access === "pi") return true;
	if (route.access === "public" && request.headers.origin === undefined)
		return isFromOwnPage({ method: "GET", headers: request.headers }, hub);
	return isFromOwnPage(request, hub, route.framed);
}

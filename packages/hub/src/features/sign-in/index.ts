// Sign-in: who is this? Better Auth talks to the providers and keeps the sign-ins, the gate asks for a proven email.
// Of Better Auth's paths only those named here are let through, each with our own body or none.

import type { IncomingHttpHeaders } from "node:http";
import { object, optional, text } from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import { type Answer, done, json, redirect, refusal, withCookies } from "../../core/answer.ts";
import { signInPage } from "../../core/contract.ts";
import { cookie, cookieIn, KEPT_SECONDS } from "../../core/cookies.ts";
import type { Database } from "../../core/database.ts";
import type { Feature } from "../../core/feature.ts";
import type { Identify } from "../../core/front-door.ts";
import type { Log } from "../../core/log.ts";
import { pathAt } from "../../core/places.ts";
import { route } from "../../core/route.ts";
import { isPageLoad } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import { Accounts } from "./accounts.ts";
import { AUTH_PATH, createAuth } from "./auth.ts";
import { refusedPage, type SignInOption } from "./contract.ts";
import { migrate } from "./migrate.ts";
import { Providers } from "./providers.ts";

export type SignIn = {
	readonly feature: Feature;
	readonly person: Identify["person"];
	readonly isOver: Identify["isOver"];
	/** Who is signed in as `session` now: nobody once that sign-in ended. Only asks. */
	readonly standing: (session: string) => Person | undefined;
	/** When the oldest sign-in of `email` that still stands began. */
	readonly since: (email: string) => number | undefined;
	/** A browser used this sign-in: its time starts anew. */
	readonly keep: (session: string) => void;
	/** Ends this sign-in, and closes all that is open with it. */
	readonly signOut: (session: string) => void;
};

type Parts = {
	readonly settings: Settings;
	readonly database: Database;
	readonly log: Log;
	/** Whether a Pi lets this email in. */
	readonly isGuest: (email: string) => boolean;
	/** A sign-in began or ended: what was open with one that did has to close. */
	readonly onChanged: () => void;
};

/** What a button of the sign-in page sends: the provider, and the page to go on to. */
const Picked = object({ provider: text({ min: 1, max: 40 }), next: optional(text({ max: 10_000 })) });

const SESSION_COOKIE = "hub.session_token";

const TRIES = { times: 20, perMs: 60_000 };

export function createSignIn({ settings, database, log, isGuest, onChanged }: Parts): SignIn {
	const options = {
		database: database.raw,
		hub: settings.hub,
		secret: settings.secret,
		owner: settings.owner,
		onProblem: (line: string) => log.info(`sign-in: ${line}`),
	};
	const auth = createAuth(options);
	const accounts = new Accounts(database);
	const providers = new Providers(settings.providers, (provider) => createAuth(options, provider));

	const personOf = (email: string, session: string): Person => ({
		who: { by: "email", id: email },
		owner: email === settings.owner,
		session,
	});

	/** A request to Better Auth with only what it needs of the browser's: its cookies. */
	const asked = (path: string, headers: IncomingHttpHeaders, body?: unknown): Request =>
		new Request(`${settings.hub}${AUTH_PATH}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				origin: settings.hub,
				...(headers.cookie === undefined ? {} : { cookie: headers.cookie }),
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});

	/** Ends the sign-in this browser has, if any. It keeps the cookie, which opens nothing now: see `straightOn`. */
	const forget = async (headers: IncomingHttpHeaders): Promise<void> => {
		await auth.handler(asked("/sign-out", headers, {}));
		onChanged();
	};

	/** Begins a sign-in: where at the provider to go, with the cookies to come back with. */
	const begin = async (provider: string, next: string, headers: IncomingHttpHeaders) => {
		const answer = await providers.answer(
			provider,
			asked("/sign-in/social", headers, {
				provider,
				callbackURL: settings.hub + next,
				errorCallbackURL: settings.hub + signInPage(next),
				disableRedirect: true,
			}),
		);
		if (answer === "unknown") return answer;
		if (answer === "silent" || !answer.ok) return "silent";
		const { url } = (await answer.json()) as { url: string };
		return { url, cookies: answer.headers.getSetCookie() };
	};

	/**
	 * With one provider there is nothing to pick, so its page comes at once. Not after a refusal, which our page explains, and
	 * not in a browser that was signed in before: the provider may still know them, and would undo their signing out. Such a
	 * browser has the cookie of the sign-in that ended, wherever that was ended.
	 */
	const straightOn = async ({ query, headers }: { query: URLSearchParams; headers: IncomingHttpHeaders }) => {
		const [only, ...others] = settings.providers;
		if (only === undefined || others.length > 0 || query.has("error")) return undefined;
		if (cookieIn(headers.cookie, SESSION_COOKIE) !== undefined) return undefined;
		// The health check is none, and no provider's business.
		if (!isPageLoad({ method: "GET", headers })) return undefined;
		const next = pathAt(settings.hub, query.get("next"));
		const begun = await begin(only.id, next, headers);
		return typeof begun === "string"
			? redirect(refusedPage("provider_silent", next))
			: redirect(begun.url, begun.cookies);
	};

	/**
	 * Better Auth's answer to someone who comes back from a provider or by a link: on to another page, signed in or not.
	 * A browser has one sign-in, so a new one ends the one before: signing out later then ends all that was opened.
	 */
	const arrived = async (answer: Response, headers: IncomingHttpHeaders): Promise<Answer> => {
		const cookies = answer.headers.getSetCookie();
		if (cookies.some((each) => each.startsWith(`__Host-${SESSION_COOKIE}=`))) await forget(headers);
		return redirect(answer.headers.get("location") ?? refusedPage("failed"), cookies);
	};

	/** The sign-in a browser's cookie names, while it stands. */
	const signedIn = ({ cookie }: IncomingHttpHeaders) =>
		cookie === undefined
			? null
			: auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } });

	return {
		isOver: async (headers) =>
			cookieIn(headers.cookie, SESSION_COOKIE) !== undefined && (await signedIn(headers)) === null,
		person: async (headers) => {
			const found = await signedIn(headers);
			if (found === null) return undefined;
			// Better Auth's own would end after 30 days, also for someone who is at their Pis every day.
			const value = cookieIn(headers.cookie, SESSION_COOKIE) ?? "";
			const person = personOf(found.user.email, found.session.id);
			return { person, cookies: [cookie(SESSION_COOKIE, value, KEPT_SECONDS)] };
		},
		standing: (session) => {
			const email = accounts.emailOf(session, Date.now());
			return email === undefined ? undefined : personOf(email, session);
		},
		since: (email) => accounts.since(email, Date.now()),
		keep: (session) => accounts.keep(session, Date.now()),
		signOut: (session) => {
			accounts.end(session);
			onChanged();
		},
		feature: {
			pages: [{ path: "/sign-in", access: "public", skip: { limit: TRIES, to: straightOn } }],
			start: () => migrate(auth),
			tidy: (now) => {
				const ranOut = accounts.forget(now);
				accounts.forgetStrangers(now, (email) => email === settings.owner || isGuest(email));
				if (ranOut) onChanged();
			},
			routes: [
				route({
					method: "GET",
					path: "/api/sign-in",
					access: "public",
					handle: () => json(settings.providers.map(({ id, label }): SignInOption => ({ id, label }))),
				}),
				route({
					method: "POST",
					path: "/api/sign-in",
					access: "public",
					limit: TRIES,
					body: Picked,
					handle: async ({ headers, body }) => {
						const begun = await begin(body.provider, pathAt(settings.hub, body.next), headers);
						if (begun === "unknown") return refusal(404, "not_found");
						if (begun === "silent") return refusal(502, "provider_silent");
						return withCookies(json({ url: begun.url }), begun.cookies);
					},
				}),
				// Where a provider sends people back.
				route({
					method: "GET",
					path: `${AUTH_PATH}/callback/:provider`,
					access: "public",
					limit: TRIES,
					handle: async ({ params, query, headers }) => {
						const answer = await providers.answer(
							params.provider,
							asked(`/callback/${params.provider}?${query}`, headers),
						);
						if (answer === "unknown") return refusal(404, "not_found");
						return answer === "silent" ? redirect(refusedPage("provider_silent")) : arrived(answer, headers);
					},
				}),
				// The owner's one-time link.
				route({
					method: "GET",
					path: `${AUTH_PATH}/magic-link/verify`,
					access: "public",
					limit: TRIES,
					handle: async ({ query, headers }) => {
						const link = new URLSearchParams({
							token: query.get("token") ?? "",
							callbackURL: "/",
							errorCallbackURL: "/sign-in",
						});
						return arrived(await auth.handler(asked(`/magic-link/verify?${link}`, headers)), headers);
					},
				}),
				route({
					method: "POST",
					path: "/api/sign-out",
					access: "public",
					handle: async ({ headers }) => {
						await forget(headers);
						return done;
					},
				}),
				// Also where someone else has a browser of theirs, or a copy of its cookies.
				route({
					method: "POST",
					path: "/api/sign-out/everywhere",
					access: "signed-in",
					handle: ({ person }) => {
						accounts.endAll(person.session);
						onChanged();
						return done;
					},
				}),
			],
		},
	};
}

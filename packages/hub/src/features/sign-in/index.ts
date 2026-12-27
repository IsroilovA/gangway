// Sign-in: who is this? Better Auth talks to the providers and keeps the sign-ins, the gate decides who gets in.
// Of Better Auth's paths only those named here are let through, each with our own body or none.

import type { IncomingHttpHeaders } from "node:http";
import { object, optional, text } from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import { type Answer, done, json, redirect, refusal } from "../../core/answer.ts";
import { cookie, cookieIn, KEPT_SECONDS } from "../../core/cookies.ts";
import type { Database } from "../../core/database.ts";
import type { Feature } from "../../core/feature.ts";
import { type Identify, signInPage } from "../../core/front-door.ts";
import type { Log } from "../../core/log.ts";
import { pathAt } from "../../core/places.ts";
import { route } from "../../core/route.ts";
import type { Settings } from "../../core/settings.ts";
import { Accounts } from "./accounts.ts";
import { AUTH_PATH, createAuth } from "./auth.ts";
import { refusedPage, type SignInOption } from "./contract.ts";
import { isExpected } from "./gate.ts";
import { migrate } from "./migrate.ts";
import { Providers } from "./providers.ts";

export type SignIn = {
	readonly feature: Feature;
	readonly person: Identify["person"];
	/** Who is signed in as `session` now: nobody once that sign-in ended or they were taken off the list. Only asks. */
	readonly standing: (session: string) => Person | undefined;
	/** A browser used this sign-in: its time starts anew. */
	readonly keep: (session: string) => void;
	/** The list may have changed: whoever isn't on it any more is signed out, and what they have open closes. */
	readonly recheck: () => void;
	/** Ends this sign-in, and closes all that is open with it. */
	readonly signOut: (session: string) => void;
};

type Parts = {
	readonly settings: Settings;
	readonly database: Database;
	readonly log: Log;
	/** Whether a Pi lets this email in. */
	readonly isGuest: (email: string) => boolean;
	/** A sign-in ended: what was open with it has to close. */
	readonly onEnded: () => void;
};

/** What a button of the sign-in page sends: the provider, and the page to go on to. */
const Picked = object({ provider: text({ min: 1, max: 40 }), next: optional(text({ max: 10_000 })) });

const SESSION_COOKIE = "hub.session_token";

const TRIES = { times: 20, perMs: 60_000 };

export function createSignIn({ settings, database, log, isGuest, onEnded }: Parts): SignIn {
	const expected = isExpected(settings, isGuest);
	const options = {
		database: database.raw,
		hub: settings.hub,
		secret: settings.secret,
		owner: settings.owner,
		isExpected: expected,
		onProblem: (line: string) => log.info(`sign-in: ${line}`),
	};
	const auth = createAuth(options);
	const accounts = new Accounts(database);
	const providers = new Providers(settings.providers, (provider) => createAuth(options, provider));

	const recheck = () => {
		accounts.keepOnly(expected);
		onEnded();
	};

	const personOf = (email: string, session: string): Person | undefined =>
		expected(email) ? { email, owner: email === settings.owner, session } : undefined;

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

	/** Ends the sign-in this browser has, if any. Answers the cookies that make it forget. */
	const forget = async (headers: IncomingHttpHeaders): Promise<readonly string[]> => {
		const answer = await auth.handler(asked("/sign-out", headers, {}));
		onEnded();
		return answer.headers.getSetCookie();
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

	return {
		person: async (headers) => {
			if (headers.cookie === undefined) return undefined;
			const found = await auth.api.getSession({
				headers: new Headers({ cookie: headers.cookie }),
				query: { disableCookieCache: true },
			});
			const person = found === null ? undefined : personOf(found.user.email, found.session.id);
			if (person === undefined) return undefined;
			// Better Auth's own would end after 30 days, also for someone who is at their Pis every day.
			const value = cookieIn(headers.cookie, SESSION_COOKIE) ?? "";
			return { person, cookies: [cookie(SESSION_COOKIE, value, KEPT_SECONDS)] };
		},
		standing: (session) => {
			const email = accounts.emailOf(session, Date.now());
			return email === undefined ? undefined : personOf(email, session);
		},
		keep: (session) => accounts.keep(session, Date.now()),
		recheck,
		signOut: (session) => {
			accounts.end(session);
			onEnded();
		},
		feature: {
			pages: [{ path: "/sign-in", access: "public" }],
			start: async () => {
				await migrate(auth);
				// Another owner in the settings.
				recheck();
			},
			tidy: (now) => accounts.forget(now),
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
						const next = pathAt(settings.hub, body.next);
						const answer = await providers.answer(
							body.provider,
							asked("/sign-in/social", headers, {
								provider: body.provider,
								callbackURL: settings.hub + next,
								errorCallbackURL: settings.hub + signInPage(next),
								disableRedirect: true,
							}),
						);
						if (answer === "unknown") return refusal(404, "not_found");
						if (answer === "silent" || !answer.ok) return refusal(502, "provider_silent");
						const { url } = (await answer.json()) as { url: string };
						return withCookies(json({ url }), answer.headers.getSetCookie());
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
					handle: async ({ headers }) => withCookies(done, await forget(headers)),
				}),
				// Also where someone else has a browser of theirs, or a copy of its cookies.
				route({
					method: "POST",
					path: "/api/sign-out/everywhere",
					access: "signed-in",
					handle: ({ person }) => {
						accounts.endAll(person.session);
						onEnded();
						return done;
					},
				}),
			],
		},
	};
}

const withCookies = (answer: Answer, cookies: readonly string[]): Answer => ({
	...answer,
	headers: [...answer.headers, ...cookies.map((each) => ["set-cookie", each] as const)],
});

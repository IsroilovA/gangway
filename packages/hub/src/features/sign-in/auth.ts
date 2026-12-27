// Better Auth, set up so that the gate decides. `docs/proofs/sign-in.md` says why each setting is as it is.

import type { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { genericOAuth, magicLink } from "better-auth/plugins";
import type { Provider } from "../../core/settings.ts";
import { type Claims, provesEmail, refusalOf } from "./gate.ts";

export const AUTH_PATH = "/api/auth";

/** How long a sign-in lasts after it was last used, and how often its use is noted. */
export const SESSION_SECONDS = 30 * 24 * 3600;
export const NOTED_SECONDS = 24 * 3600;

const LINK_SECONDS = 600;

export type AuthOptions = {
	readonly database: DatabaseSync;
	readonly hub: string;
	readonly secret: string;
	readonly owner: string;
	/** Whether this email, in lower case, is on the list right now. */
	readonly isExpected: (email: string) => boolean;
	/** Gets the owner's one-time link. */
	readonly onLink?: (url: string) => void;
	readonly onProblem: (line: string) => void;
};

/** What Better Auth reports, without what follows: it quotes addresses there, which are a stranger's to choose. */
const reported = (message: unknown): string => (String(message).split(/[:\r\n]/)[0] ?? "").slice(0, 100);

/** An instance that knows at most one provider: one that hangs then blocks no other, and never the owner's link. */
export function createAuth(options: AuthOptions, provider?: Provider) {
	return betterAuth({
		database: options.database,
		baseURL: options.hub,
		basePath: AUTH_PATH,
		secret: options.secret,
		telemetry: { enabled: false },
		// The front door counts attempts, for these routes as for all others.
		rateLimit: { enabled: false },
		// The rest of what it logs can hold what a provider said about someone.
		logger: { level: "error", log: (_level, message) => options.onProblem(reported(message)) },
		// `throw`: to the front door and its log. By itself it prints whole errors to the console, with what a stranger sent.
		onAPIError: { errorURL: "/sign-in", throw: true },
		socialProviders: provider?.kind === "google" ? { google: googleOf(provider) } : {},
		// Never `trustedProviders`: it links emails nobody verified.
		account: { updateAccountOnSignIn: false, accountLinking: { enabled: true, updateUserInfoOnLink: false } },
		// The cookie cache would keep someone in who was taken off the list.
		session: { cookieCache: { enabled: false }, expiresIn: SESSION_SECONDS, updateAge: NOTED_SECONDS },
		// The only way to `__Host-`: by itself Better Auth knows `__Secure-`.
		advanced: {
			useSecureCookies: false,
			cookiePrefix: "__Host-hub",
			defaultCookieAttributes: { secure: true },
			// Said outright: Better Auth leaves it out by itself where it finds that it is being tested.
			disableOriginCheck: false,
		},
		user: {
			validateUserInfo: async ({ user, source }, ctx) => {
				const returning = source.action !== "create-user" && user.id !== undefined && user.id !== null;
				const stored = returning ? await ctx.context.internalAdapter.findUserById(String(user.id)) : null;
				const error = refusalOf(
					{
						by: source.method === "oauth" ? "provider" : source.method === "magic-link" ? "link" : "other",
						email: user.email ?? undefined,
						verified: user.emailVerified === true,
						// Someone returning without a stored user is no one we know.
						stored: returning ? (stored?.email ?? "") : undefined,
					},
					options.owner,
					options.isExpected,
				);
				return error === undefined ? undefined : { error };
			},
		},
		databaseHooks: {
			session: {
				create: {
					// The gate isn't asked for a returning owner's link, nor again when the list changed since.
					before: async (session, ctx) => {
						const user = await ctx?.context.internalAdapter.findUserById(session.userId);
						return user && options.isExpected(user.email) ? undefined : false;
					},
				},
			},
			account: {
				create: {
					// The hub never asks the provider anything later, so it keeps none of its tokens.
					before: async () => ({ data: { accessToken: null, refreshToken: null, idToken: null } }),
				},
			},
		},
		plugins: [
			genericOAuth({ config: provider === undefined || provider.kind === "google" ? [] : [oidcOf(provider)] }),
			magicLink({
				expiresIn: LINK_SECONDS,
				storeToken: "hashed",
				sendMagicLink: ({ url }) => options.onLink?.(url),
			}),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;

const googleOf = (provider: Provider & { kind: "google" }) => ({
	clientId: provider.clientId,
	clientSecret: provider.clientSecret,
	disableIdTokenSignIn: true,
	// Else someone refused with one account is sent back with the same one.
	prompt: "select_account" as const,
	mapProfileToUser: (claims: Claims) => ({ emailVerified: provesEmail(provider.kind, claims) }),
});

const oidcOf = (provider: Provider & { kind: "oidc" | "cloudflare" }) => ({
	providerId: provider.id,
	discoveryUrl: provider.discoveryUrl,
	clientId: provider.clientId,
	clientSecret: provider.clientSecret,
	scopes: ["openid", "email", "profile"],
	pkce: true,
	requireIdTokenVerification: true,
	mapProfileToUser: (claims: Claims) => ({ emailVerified: provesEmail(provider.kind, claims) }),
});

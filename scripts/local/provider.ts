// A real OIDC provider for this computer (`oidc-provider`), with people who say what we want them to say. Its sign-in
// form takes one of their names, and any password.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
// It has no types of its own.
// @ts-expect-error
import OidcProvider from "oidc-provider";

export const CLIENT = { id: "hub", secret: "for-this-computer-only" };

/** What the provider says about someone. */
export type Claims = { sub: string; email: string; email_verified?: boolean; name?: string };

export type LocalProvider = {
	readonly discoveryUrl: string;
	/** By the name they sign in with. May change at any time. */
	readonly people: Map<string, Claims>;
	readonly stop: () => void;
};

export async function startProvider(
	redirectUri: string,
	people: Readonly<Record<string, Claims>>,
	/** How long it knows a browser. By itself not at all, so that someone refused can come back as another. */
	remembersSeconds = 1,
): Promise<LocalProvider> {
	const known = new Map(Object.entries(people));
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const provider = new OidcProvider(issuer, {
		clients: [{ client_id: CLIENT.id, client_secret: CLIENT.secret, redirect_uris: [redirectUri] }],
		conformIdTokenClaims: false,
		claims: { openid: ["sub"], email: ["email", "email_verified"], profile: ["name"] },
		cookies: { keys: ["for-this-computer-only"] },
		pkce: { required: () => true },
		findAccount: (_ctx: unknown, name: string) => {
			const claims = known.get(name);
			return claims && { accountId: name, claims: () => claims };
		},
		ttl: { Session: remembersSeconds },
		// No page asking for consent.
		loadExistingGrant: async ({ oidc }: { oidc: OidcContext }) => {
			const grant = new oidc.provider.Grant({ clientId: oidc.client.clientId, accountId: oidc.session.accountId });
			grant.addOIDCScope("openid email profile");
			await grant.save();
			return grant;
		},
	});
	server.on("request", provider.callback());
	return {
		discoveryUrl: `${issuer}/.well-known/openid-configuration`,
		people: known,
		stop: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}

type OidcContext = {
	readonly client: { readonly clientId: string };
	readonly session: { readonly accountId: string };
	readonly provider: {
		readonly Grant: new (of: object) => { addOIDCScope(scope: string): void; save(): Promise<string> };
	};
};

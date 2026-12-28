// Signing in whom the hub names, without a second login: who stands behind a request of the link, and the script that
// takes a page that lost its sign-in back to the route where Pi gives it a new one.

import type { Ctx, MessageData } from "@earendil-works/pi-roam/v1";
import type { PageHeadScript } from "@earendil-works/pi-roam/v1/server";
import type { RelayedIdentitySource, SignInProvider } from "@earendil-works/pi-roam/v1/server/sign-in";
import { LEAVE_PATH, SIGN_IN_ROUTE } from "../../protocol/index.ts";
import { PROVIDERS } from "../people/guests.ts";
import { gangwayPlugin } from "../plugin.ts";
import { principalOf, RELAY } from "./mark.ts";

/** Under this name Pi knows its owner's identity from the hub. */
export const OWNER = gangwayPlugin.id("owner");

/** What Pi takes a guest for: an admission can't be signed in again once its sign-ins ended. */
const KINDS = { email: "identity", admission: "admission" } as const;

export const ownerProvider = (title: MessageData): SignInProvider => ({ name: OWNER, title, routes: {} });

/** `reported`: resolves once the hub knows that whoever it calls `id` may enter, and so lets the page go on. */
export const identities = (reported: (id: string, ctx: Ctx) => Promise<void>): RelayedIdentitySource => ({
	relay: RELAY,
	route: SIGN_IN_ROUTE,
	leave: LEAVE_PATH,
	identityOf: (request) => {
		const principal = principalOf(request);
		if (principal === undefined || principal.kind === "nobody") return undefined;
		if (principal.kind === "owner") return { kind: "owner", provider: OWNER, subject: "owner" };
		const { kind, who } = principal;
		return { kind: kind === "joining" ? kind : KINDS[who.by], provider: PROVIDERS[who.by], subject: who.id };
	},
	joined: ({ subject }, ctx) => reported(subject, ctx),
});

/**
 * Runs on every page without a sign-in, and does something only at `address`, this Pi's at the hub. A few times in a
 * short while at most: a sign-in that keeps failing then shows Pi's own page.
 */
export const signInScript = (address: string | undefined): PageHeadScript => ({
	when: "signedOut",
	source:
		address === undefined
			? ""
			: `(()=>{try{
if(location.origin!==${JSON.stringify(address)}||location.pathname.startsWith("/_"))return;
const key="gangway-signing-in",now=Date.now();
const tries=JSON.parse(sessionStorage.getItem(key)??"[]").filter((at)=>now-at<10000);
if(tries.length>2)return;
sessionStorage.setItem(key,JSON.stringify([...tries,now]));
location.replace("/_pi-roam/sign-in/${SIGN_IN_ROUTE}/#"+new URLSearchParams({route:location.pathname+location.search}));
}catch{}})();`,
});

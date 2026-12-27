// Signing in whom the hub names, without a second login: who stands behind a request of the link, and the script that
// takes a page that lost its sign-in back to the route where Pi gives it a new one.

import type { Ctx, MessageData } from "@earendil-works/pi-roam/v1";
import type { PageHeadScript } from "@earendil-works/pi-roam/v1/server";
import type { RelayedIdentitySource, SignInProvider } from "@earendil-works/pi-roam/v1/server/sign-in";
import { LEAVE_PATH, SIGN_IN_ROUTE } from "../../protocol/index.ts";
import { GUEST } from "../people/guests.ts";
import { gangwayPlugin } from "../plugin.ts";
import { principalOf, RELAY } from "./mark.ts";

const OWNER = gangwayPlugin.id("owner");

export const ownerProvider = (title: MessageData): SignInProvider => ({ name: OWNER, title, routes: {} });

/** `reported`: resolves once the hub knows that this email may enter, and so lets the page go on. */
export const identities = (reported: (email: string, ctx: Ctx) => Promise<void>): RelayedIdentitySource => ({
	relay: RELAY,
	route: SIGN_IN_ROUTE,
	leave: LEAVE_PATH,
	identityOf: (request) => {
		const who = principalOf(request);
		if (who === undefined) return undefined;
		if (who.kind === "owner") return { kind: "owner", provider: OWNER, subject: "owner" };
		return { kind: who.kind === "guest" ? "identity" : "joining", provider: GUEST, subject: who.email };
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

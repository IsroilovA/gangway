/// <reference types="vite/client" />
// The hub's web app: finds the pages of the features and shows the one that was loaded. Who may see it was decided by
// the server (`web-app.ts`), before any of this ran.

import { type ComponentType, useEffect } from "react";
import type { Me } from "../access.ts";
import { SIGN_IN_PATH } from "../contract.ts";
import { Frame } from "./frame.tsx";

/** What a feature's `web/page.tsx` exports. */
type PageFile = {
	readonly path: string;
	/** Ends what it keeps in this browser for whoever was signed in. */
	readonly signedOut?: () => Promise<void>;
} & (
	| { readonly tab?: undefined; readonly Page: ComponentType }
	/** `tab`: its word in the hub's navigation. The page is drawn in the frame all such pages share. */
	| { readonly tab: string; readonly Page: ComponentType<{ readonly me: Me }> }
);

const pages = Object.values(import.meta.glob<PageFile>("../../features/*/web/page.tsx", { eager: true }));
const tabs = pages.flatMap(({ path, tab }) => (tab === undefined ? [] : [{ path, tab }]));

/** Any link may lead to the sign-in page, so the hub is asked whether they are signed out. */
async function endSignedOut(): Promise<void> {
	if ((await fetch("/api/me")).status !== 401) return;
	for (const { signedOut } of pages) await signedOut?.();
}

export function App() {
	useEffect(() => {
		if (location.pathname === SIGN_IN_PATH) void endSignedOut();
	}, []);
	const shown = pages.find(({ path }) => path === location.pathname);
	if (shown === undefined) return null;
	if (shown.tab === undefined) return <shown.Page />;
	return <Frame tabs={tabs}>{(me) => <shown.Page me={me} />}</Frame>;
}

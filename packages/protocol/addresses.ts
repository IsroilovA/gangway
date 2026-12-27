// What hub and plugin both know about addresses.

import { text } from "./check.ts";

/** The most characters in a label, the first part of an address below the hub's domain, that is made from a name. */
export const LABEL_MAX = 30;

/** A label that someone may choose. */
export const Label = text({ max: LABEL_MAX, pattern: /^[a-z0-9]+(-[a-z0-9]+)*$/ });

/** The plugin's sign-in route in Pi (`RelayedIdentities`): Pi signs in there whomever the hub names. */
export const SIGN_IN_ROUTE = "gangway";

/** Where a page is signed in to Pi, which then opens `route`, a path and query of this Pi. */
export const signInAt = (route: string): string =>
	`/_pi-roam/sign-in/${SIGN_IN_ROUTE}/#${new URLSearchParams({ route })}`;

/** Pi's page for its invite links, with all it needs below it. A link has its secret behind this. */
export const INVITE_PATH = "/_pi-roam/invite/";

/**
 * Whether `path`, with its query, is Pi's invite page and nothing else: all that someone may ask for whom the Pi doesn't
 * know. Read as Pi's own server reads it, which takes `..` and `\` for ways out of there.
 */
export const isInvite = (path: string): boolean =>
	path.startsWith(INVITE_PATH) &&
	URL.canParse(`http://pi${path}`) &&
	new URL(`http://pi${path}`).pathname.startsWith(INVITE_PATH);

/** Pi's invite page with the secret of the link `path` where its script alone reads it, and no server any more. */
export const inviteAt = (path: string): string =>
	`${INVITE_PATH}#${new URL(`http://pi${path}`).pathname.slice(INVITE_PATH.length)}`;

/** The hub's, not Pi's: ends this browser's whole sign-in, at every Pi. Pi's own sign-out goes there. */
export const LEAVE_PATH = "/__leave";

/** Whether `hostname` is this computer. Secrets may cross to it without https, and to nowhere else. */
export const isThisComputer = (hostname: string): boolean =>
	hostname === "127.0.0.1" || hostname === "localhost" || hostname.endsWith(".localhost");

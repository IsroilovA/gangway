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

/** The path of a request for `path`, without its query, as Pi's own server reads it: `..` and `\` are ways out of a folder. */
export const pathInPi = (path: string): string => new URL(`http://pi${path}`).pathname;

const isBelow = (folder: string, path: string): boolean => path.startsWith(folder) && pathInPi(path).startsWith(folder);

/** Whether `path`, with its query, is Pi's invite page and nothing else: all that someone who joins may ask for. */
export const isInvite = (path: string): boolean => isBelow(INVITE_PATH, path);

/** Whether `path` is where Pi has what its plugins answer (`/x/<plugin>/…`), and with it their webhooks. */
export const isPluginRoute = (path: string): boolean => isBelow("/x/", path);

/** Pi's invite page with the secret of the link `path` where its script alone reads it, and no server any more. */
export const inviteAt = (path: string): string => `${INVITE_PATH}#${pathInPi(path).slice(INVITE_PATH.length)}`;

/** The hub's, not Pi's: ends this browser's whole sign-in, at every Pi. Pi's own sign-out goes there. */
export const LEAVE_PATH = "/__leave";

/** Whether `hostname` is this computer. Secrets may cross to it without https, and to nowhere else. */
export const isThisComputer = (hostname: string): boolean =>
	hostname === "127.0.0.1" || hostname === "localhost" || hostname.endsWith(".localhost");

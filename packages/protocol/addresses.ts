// What hub and plugin both know about addresses.

/** The plugin's sign-in route in Pi (`RelayedIdentities`): Pi signs in there whomever the hub names. */
export const SIGN_IN_ROUTE = "gangway";

/** Where a page is signed in to Pi, which then opens `route`, a path and query of this Pi. */
export const signInAt = (route: string): string =>
	`/_pi-roam/sign-in/${SIGN_IN_ROUTE}/#${new URLSearchParams({ route })}`;

/** Where Pi's own invite links lead. The hub answers there: people join by email. */
export const INVITE_PATH = "/_pi-roam/invite/";

/** The hub's, not Pi's: ends this browser's whole sign-in, at every Pi. Pi's own sign-out goes there. */
export const LEAVE_PATH = "/__leave";

/** Whether `hostname` is this computer. Secrets may cross to it without https, and to nowhere else. */
export const isThisComputer = (hostname: string): boolean =>
	hostname === "127.0.0.1" || hostname === "localhost" || hostname.endsWith(".localhost");

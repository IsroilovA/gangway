// What the core and the hub's pages share.

/** Where every way out leads, and everyone who isn't signed in. */
export const SIGN_IN_PATH = "/sign-in";

/** The way there, and back to `next`. */
export const signInPage = (next: string): string => `${SIGN_IN_PATH}?${new URLSearchParams({ next })}`;

/** Where an open page listens (`changes.ts`), and the words it hears. */
export const CHANGES_PATH = "/api/changes";

/** A list of theirs is another one now. */
export const CHANGED = "changed";
/** Nothing is new. Said every ten seconds: a page can't tell a connection that died from a silent one. */
export const ALIVE = "alive";

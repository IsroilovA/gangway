// What the core and the hub's pages share.

/** Where someone who isn't signed in goes, and comes back from to `next`. */
export const signInPage = (next: string): string => `/sign-in?${new URLSearchParams({ next })}`;

/** Where an open page listens (`changes.ts`), and the words it hears. */
export const CHANGES_PATH = "/api/changes";

/** A list of theirs is another one now. */
export const CHANGED = "changed";
/** Nothing is new. Said every ten seconds: a page can't tell a connection that died from a silent one. */
export const ALIVE = "alive";

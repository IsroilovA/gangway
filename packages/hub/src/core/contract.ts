// What `changes.ts` and the hub's pages share: where they listen, and the words they hear.

export const CHANGES_PATH = "/api/changes";

/** A list of theirs is another one now. */
export const CHANGED = "changed";
/** Nothing is new. Said every ten seconds: a page can't tell a connection that died from a silent one. */
export const ALIVE = "alive";

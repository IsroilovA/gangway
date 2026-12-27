// The way to the page that shows a Pi in a frame, for whoever leads there.

/** Without more, the Pi that was open last. The manifest starts here. */
export const APP_PATH = "/app";

const SHOW = "show";

/** Where the app shows `address`, a Pi's. */
export const appAt = (address: string): string => `${APP_PATH}?${new URLSearchParams({ [SHOW]: address })}`;

/** The address in the app's own, if it has one. */
export const shownAt = (search: string): string | null => new URLSearchParams(search).get(SHOW);

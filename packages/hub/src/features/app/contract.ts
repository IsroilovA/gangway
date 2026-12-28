// The way to the page that shows a Pi in a frame, for whoever leads there, and what it shares with its service worker.

/** Without more, the Pi that was open last. The manifest starts here. */
export const APP_PATH = "/app";

const SHOW = "show";

/** Where the app shows `address`, a Pi's. */
export const appAt = (address: string): string => `${APP_PATH}?${new URLSearchParams({ [SHOW]: address })}`;

/** The address in the app's own, if it has one. */
export const shownAt = (search: string): string | null => new URLSearchParams(search).get(SHOW);

/** The script of the service workers that show notifications (`web/notifications/worker.js`). */
export const WORKER_PATH = `${APP_PATH}/notifications/worker.js`;

/** The scope of the one that is the Pi's with this id. No page is in there, so it controls none. */
export const workerFolder = (id: string): string => `${APP_PATH}/notifications/${id}/`;

/** It asks an open page to go to `url`. The page answers on the port if it does. */
export const TAP = "tap";

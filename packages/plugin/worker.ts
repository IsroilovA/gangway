// The plugin in a session's worker: what its agents get, and where they work.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { machinesInWorker } from "./machines/worker.ts";
import { pageTools } from "./pages/tools.ts";

export default defineFacet((host, self) => {
	pageTools(host, self);
	machinesInWorker(host, self);
});

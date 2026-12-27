// What the build takes from Pi's packages and lays beside the hub's pages. The packages themselves stay development ones:
// with them would come three AI vendors' libraries, which have no business on the computer that holds the hub.

import { constants, cpSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PI_ENV_FOLDER, SYSTEMS } from "./src/features/machines/script.ts";
import { PI_HOME_SCREEN_FOLDER } from "./src/features/visits/index.ts";

const from = (name: string, relative: string) => fileURLToPath(new URL(relative, import.meta.resolve(name)));

/** `folder`: where the hub's pages are. */
export function layFromPi(folder: string): void {
	// Its programs, for the hub to give to computers.
	const programs = from("@earendil-works/pi-env", "../bin");
	for (const system of SYSTEMS)
		cpSync(join(programs, `pi-env-${system}`, "pi-env"), join(folder, PI_ENV_FOLDER, system), {
			mode: constants.COPYFILE_FICLONE,
		});
	// Its icons and manifest: a Pi on a home screen looks like Pi.
	const web = from("@earendil-works/pi-roam/v1", "../../../../src/web/public");
	for (const name of ["manifest.webmanifest", "icons"])
		cpSync(join(web, name), join(folder, PI_HOME_SCREEN_FOLDER, name), { recursive: true });
}

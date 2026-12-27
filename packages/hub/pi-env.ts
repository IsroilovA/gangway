// pi-env's programs for the hub to give to computers, laid beside its built pages. The package itself stays a development
// one: with it would come three AI vendors' libraries, which have no business on the computer that holds the hub.

import { constants, cpSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PI_ENV_FOLDER, SYSTEMS } from "./src/features/machines/script.ts";

const programs = fileURLToPath(new URL("../bin", import.meta.resolve("@earendil-works/pi-env")));

/** `folder`: where the hub's pages are. */
export function layPiEnv(folder: string): void {
	for (const system of SYSTEMS)
		cpSync(join(programs, `pi-env-${system}`, "pi-env"), join(folder, PI_ENV_FOLDER, system), {
			mode: constants.COPYFILE_FICLONE,
		});
}

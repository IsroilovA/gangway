// Whether someone may work on a machine: Pi's own rule, for our kind of machine.

import type { Caller } from "@earendil-works/pi-roam/v1";
import type { givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { GangwayMachine } from "./contract.ts";

/** `given`: what the place gives `caller`, by thing. */
export function worksOn(given: ReturnType<typeof givesTo>["value"], machine: string, caller: Caller): boolean {
	const answer = Object.hasOwn(given, machine) ? given[machine] : undefined;
	return answer?.kind === GangwayMachine.name && machineAvailable(caller, answer);
}

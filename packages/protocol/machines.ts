// The computers a Pi can work on through the hub. They are the owner's, and so is every Pi here, so each Pi sees them all.

import { type Checked, list, object, one, text } from "./check.ts";
import { hostPath, NAME_MAX } from "./pairing.ts";

/** Far more than anyone has, so that a list has a bound. */
export const MACHINES_MAX = 100;

/** `GET`, with a Pi's secret as bearer. */
export const machinesPath = <H extends string>(host: H) => `${hostPath(host)}/machines` as const;

/** A WebSocket with a Pi's secret as bearer: the bytes of one session with the machine's pi-env. */
export const machinePath = <H extends string, M extends string>(host: H, machine: M) =>
	`${machinesPath(host)}/${machine}` as const;

/** That socket's subprotocol. */
export const MACHINE_PROTOCOL = "gangway.machine.v1";

/** A host's id: a UUID. pi-env makes its own. */
export const HostId = text({ min: 36, max: 36, pattern: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/ });

export const MachineList = object({
	machines: list(object({ id: HostId, name: text({ min: 1, max: NAME_MAX }), online: one(true, false) }), {
		max: MACHINES_MAX,
	}),
});
export type MachineList = Checked<typeof MachineList>;

// A computer the hub knows, as Pi has it: one of Pi's machines. The hub's list makes and removes them (`list.ts`), so
// people don't, and who may use one is Pi's own machine rule: Use for people, Work for a session's agents.

import { type IdOf, method, obj, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { gangwayPlugin } from "../plugin.ts";

/** `id`: the hub's for it. */
export const MachineInput = obj({ id: str() });

export const GangwayMachine = gangwayPlugin.thing("machine", {
	implements: Machine,
	version: 1,
	input: MachineInput,
	ticks: {},
});
export type GangwayMachineId = IdOf<typeof GangwayMachine>;
export const GangwayMachineId = str<GangwayMachineId>();

/** A socket of this Pi's server, and the word that opens one machine there for one session. */
export const Way = obj({ socket: str(), ticket: str() });
export type Way = Static<typeof Way>;

/** For a session's own worker, while its agents may work on the machine. The hub's secret stays on the server's side. */
export const MachineWay = gangwayPlugin.remote("machine-way", {
	version: 1,
	params: { workspace: WorkspaceId, machine: GangwayMachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { way: method(undefined, Way) },
});

/** The name of a machine's files, the same on the server and in workers. */
export const filesOf = (machine: GangwayMachineId): string => `${gangwayPlugin.name}:${machine}`;

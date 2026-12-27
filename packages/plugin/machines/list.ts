// Which machines Pi has: those the hub lists, under the names they have there. A machine keeps its id in Pi for as long
// as it is at the hub, and gets the same one when it comes back, so sessions that worked on it go on there.
//
// The hub says which there are whenever that changes, and Pi when one of them was renamed or deleted here, which is put
// back. A hub that can't be reached changes nothing. A Pi that is disconnected has no machines.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Gives, makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import type { Machines } from "../../protocol/index.ts";
import { Connection } from "../connection/connection.ts";
import { keepUp } from "../keep-up.ts";
import { gangwayPlugin } from "../plugin.ts";
import { GangwayMachine, GangwayMachineId } from "./contract.ts";

/** Server code of this plugin only. It checks no caller. */
export const MachineList = gangwayPlugin.local("machine-list", {
	version: 1,
	params: {},
	members: {
		/** The hub's id of each machine in Pi. */
		ids: map(str()),
		/** What Pi says of its things: one was made, or is gone. */
		made: method(obj({ machine: GangwayMachineId, id: str() })),
		gone: method(obj({ machine: GangwayMachineId })),
	},
});

/** The hub's id of each machine in Pi, by Pi's. Only Pi's own word changes it, so it is never ahead of what is there. */
const Stored = gangwayPlugin.document("machines", {
	schema: obj({ ids: map(str()) }),
	version: 1,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ ids: {} }),
});

export function serveMachineList(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MachineList, (_params, self) => {
		const stored = self.document(Stored);
		const things = self.get(Things, {});
		const { computers } = self.get(Connection, {});
		/** The names of our machines in Pi, as one text. */
		const names = self.writable("");
		/** What the hub lists beside what Pi has: another value whenever either is, or the two would drift apart. */
		const due = self.derive(
			[computers, stored, names],
			([wanted, { ids }, names]) => wanted && { wanted, ids, names },
		);

		const follow = async (wanted: Machines, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const there = new Map(
				Object.entries(stored.value.ids).map(([machine, id]) => [id, machine as GangwayMachineId]),
			);
			for (const { id, name } of wanted) {
				const machine = there.get(id);
				there.delete(id);
				const called = machine === undefined ? null : await things.nameOf({ thing: machine }, ctx);
				// Pi has none, also when a stop came between our note of it and its making.
				if (machine === undefined || called === null) {
					const workspace = await things.pi({}, ctx);
					const by = { kind: "person", person: await things.owner({}, ctx) } as const;
					await makeThing(things, GangwayMachine, { workspace, name, input: { id }, by, key: id }, ctx);
				} else if (called !== name) await things.rename({ thing: machine, name }, ctx);
			}
			for (const machine of there.values()) await things.remove({ thing: machine }, ctx);
		};

		const watchNames = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const owner = { kind: "person", person: await things.owner({}, ctx), name: "" } as const;
			const { answers } = await ctx.get(Gives, {
				workspace: await things.pi({}, ctx),
				callerKey: callerKey(owner),
			});
			for (;;) {
				const now = answers.value;
				const ours = Object.values(now).filter(({ kind }) => kind === GangwayMachine.name);
				names.set(JSON.stringify(ours.map(({ name }) => name)));
				await until(answers, (value) => value !== now, ctx);
			}
		};

		self.onLive(async (ctx) => {
			const failed = (error: unknown) => reportError("gangway: following the hub's list of computers", error, ctx);
			// The first goes on until this object ends, which it says by an error.
			await Promise.all([
				watchNames(ctx).catch((error: unknown) => {
					if (!ctx.abortSignal?.aborted) failed(error);
				}),
				keepUp(due, ({ wanted }) => follow(wanted, ctx), failed, ctx),
			]);
		});

		return {
			ids: self.derive([stored], ([{ ids }]) => ids),
			made: async ({ machine, id }) => {
				await stored.change(({ ids }) => {
					ids[machine] = id;
				}, BACKGROUND_CONTEXT);
				return null;
			},
			gone: async ({ machine }) => {
				await stored.change(({ ids }) => {
					delete ids[machine];
				}, BACKGROUND_CONTEXT);
				return null;
			},
		};
	});
}

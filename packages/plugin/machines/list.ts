// Which machines Pi has: those the hub lists, under the names they have there. A machine keeps its id in Pi for as long
// as it is at the hub, and gets the same one when it comes back, so sessions that worked on it go on there.
//
// The hub is asked now and then: a new computer is there within seconds, and one that was removed is closed at the hub
// already. A hub that can't be reached changes nothing. A Pi that is disconnected has no machines.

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
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineList as Listed, machinesPath } from "../../protocol/index.ts";
import { Connection } from "../connection/connection.ts";
import { askHub } from "../connection/hub-api.ts";
import { gangwayPlugin } from "../plugin.ts";
import { GangwayMachine, GangwayMachineId } from "./contract.ts";

const ASK_MS = 5_000;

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
		const connection = self.get(Connection, {});

		/** What the hub lists. `undefined`: it can't be known now. */
		const listed = async (ctx: Ctx<PiRoamPrincipal>): Promise<Listed["machines"] | undefined> => {
			const now = connection.stands.value;
			if (now.kind !== "connected") return [];
			const joined = now.link === "online" ? await connection.membership({}, ctx) : null;
			if (joined === null) return undefined;
			const request = {
				method: "GET",
				path: machinesPath(joined.host),
				secret: joined.secret,
				answers: Listed,
			} as const;
			const answer = await askHub(joined.hub, request, ctx.abortSignal);
			return answer.kind === "answer" ? answer.value.machines : undefined;
		};

		const follow = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const wanted = await listed(ctx);
			if (wanted === undefined) return;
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

		self.onLive(async (ctx) => {
			while (ctx.abortSignal?.aborted !== true) {
				const now = connection.stands.value;
				await follow(ctx).catch((error: unknown) => {
					if (ctx.abortSignal?.aborted !== true)
						reportError("gangway: following the hub's list of computers", error, ctx);
				});
				// At once when the link comes or the hub is another one.
				const wait = AbortSignal.any([AbortSignal.timeout(ASK_MS), ...(ctx.abortSignal ? [ctx.abortSignal] : [])]);
				await until(connection.stands, (value) => value !== now, withAbortSignal(wait, BACKGROUND_CONTEXT)).catch(
					() => {},
				);
			}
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

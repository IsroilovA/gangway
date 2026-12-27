// The dev servers of a machine. Its pi-env keeps the list, carries them and makes their addresses, also while this Pi is
// off. Another Pi may change them too: here that shows when they are looked at anew.

import {
	type Context,
	checkValue,
	contribute,
	type FacetHost,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	until,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Forward, ForwardId, ForwardName, MachineForwards, Opened, Port } from "@earendil-works/pi-roam/v1/ports";
import { type Connection as Client, RemoteExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import * as wire from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import { carrierOf } from "../forwards/carrier.ts";
import { ownContext } from "../live.ts";
import { messages } from "../messages.ts";
import { gangwayPlugin } from "../plugin.ts";
import { GangwayMachine, GangwayMachineId } from "./contract.ts";

/** The forwards of one machine, while someone looks. Server code of this plugin only. It checks no caller. */
const Forwards = gangwayPlugin.local("machine-forwards", {
	version: 1,
	params: { machine: GangwayMachineId },
	members: {
		now: MachineForwards,
		read: method(obj({}), MachineForwards),
		open: method(obj({ port: Port, name: opt(ForwardName), opened: Opened }), Forward),
		close: method(obj({ forward: ForwardId })),
	},
});

/** A forward as pi-env says it. `tag`: what whoever opened it kept with it. */
const Told = wire.object({
	id: wire.ForwardId,
	port: wire.whole({ min: 1, max: 65535 }),
	name: wire.optional(wire.text({ max: 200 })),
	url: wire.optional(wire.text({ max: 300 })),
});
type Told = wire.Checked<typeof Told> & { readonly tag?: unknown };
const AllTold = wire.object({ forwards: wire.list(Told, { max: 200 }) });
const OneTold = wire.object({ forward: Told });

export function serveMachineForwards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Forwards, ({ machine }, self) => {
		const keep = self.registry(MachineConnections);
		const now = self.writable<MachineForwards>({ status: { kind: "ready" }, forwards: [] });

		/** Asks its pi-env, in the session the server has with it. */
		const ask = async <T>(op: string, fields: object, check: wire.Check<T>, context: Context): Promise<T> => {
			const reached = await keep.value.reach(machine, GangwayMachine.name, context);
			const client: Client | undefined =
				reached?.env instanceof RemoteExecutionEnv ? reached.env.connection : undefined;
			if (client === undefined)
				throw cannot("the machine can't be reached: try again later", messages.message("machineFailed"));
			const answer: unknown = (await client.request(op, { ...fields }, { signal: context.abortSignal })).json;
			if (!check(answer))
				throw cannot(`the machine's pi-env gave no valid answer to ${op}`, messages.message("machineFailed"));
			return answer;
		};
		const all = async (context: Context) => (await ask("forwards", {}, AllTold, context)).forwards;
		const look = async (context: Context): Promise<MachineForwards> => {
			const seen = await all(context).then(
				(forwards): MachineForwards => ({ status: { kind: "ready" }, forwards: forwards.map(shown) }),
				(error: unknown): MachineForwards => {
					context.abortSignal?.throwIfAborted();
					const details = error instanceof Error ? error.message : "";
					const problem = { message: messages.message("machineFailed"), details };
					return { status: { kind: "unavailable", problem }, forwards: [] };
				},
			);
			now.set(seen);
			return seen;
		};

		self.onLive(async (ctx) => {
			for (;;) {
				const before = keep.value;
				await look(ctx).catch(() => {});
				// A machine went, or came back.
				await until(keep, (value) => value !== before, ctx);
			}
		});
		return {
			now: self.derive([now], ([value]) => value),
			read: (_args, ctx) => look(ctx),
			open: async ({ port, name, opened }, ctx) => {
				const there = (await all(ctx)).find((each) => each.port === port);
				const which = there === undefined ? { tag: { opened } } : { id: there.id };
				const named = name === undefined ? {} : { name };
				const { forward } = await ask("forwardSet", { ...which, ...named, port, public: false }, OneTold, ctx);
				await look(ctx);
				return shown(forward);
			},
			close: async ({ forward }, ctx) => {
				await ask("forwardRemove", { id: forward }, wire.object({}), ctx);
				await look(ctx);
				return null;
			},
		};
	});
	contribute(host, gangwayPlugin.id("machine-carrier"), (self) => {
		const live = ownContext(self);
		/** Pi asks each kind only for its own machines. */
		const held = async (machine: MachineId) => (await live).get(Forwards, { machine: machine as GangwayMachineId });
		const briefly = async <T>(
			machine: MachineId,
			act: (forwards: Awaited<ReturnType<typeof held>>) => Promise<T>,
		): Promise<T> => {
			const forwards = await held(machine);
			try {
				return await act(forwards);
			} finally {
				forwards.release();
			}
		};
		self.contribute(ForwardCarriers, [
			carrierOf({
				kind: GangwayMachine.name,
				watched: async (machine) => {
					const forwards = await held(machine);
					return { now: forwards.now, release: () => forwards.release() };
				},
				read: (machine, context) => briefly(machine, (forwards) => forwards.read({}, context)),
				open: (machine, { port, name, opened }, context) =>
					briefly(machine, (forwards) =>
						forwards.open({ port, opened, ...(name === undefined ? {} : { name }) }, context),
					),
				close: (machine, forward, context) =>
					briefly(machine, async (forwards) => void (await forwards.close({ forward }, context))),
			}),
		]);
	});
}

/** As Pi shows it. Who opened it is only known of one that a Pi with this plugin opened. */
function shown({ id, port, name = "", url, tag }: Told): Forward {
	const said = typeof tag === "object" && tag !== null && "opened" in tag ? tag.opened : undefined;
	return {
		// Of the same letters.
		forward: id as ForwardId,
		port,
		name,
		public: false,
		opened: checkValue(Opened, said) === undefined ? (said as Opened) : null,
		url: url ?? null,
		publicUrl: null,
	};
}

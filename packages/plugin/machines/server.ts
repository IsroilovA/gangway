// Machines on the server: Pi's kind for them, how the server connects to one, and the way there for a session's worker.

import {
	type Admission,
	allow,
	BACKGROUND_CONTEXT,
	type Context,
	constant,
	contribute,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import {
	Connection as Client,
	connectionFetch,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
	type Transport,
	type TransportEvents,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnection,
	MachineHosts,
	machineGone,
	machineStatus,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Connection } from "../connection/connection.ts";
import { gangwayPlugin } from "../plugin.ts";
import { channelTo, MachineChannels, serveMachineChannels } from "./channels.ts";
import { filesOf, GangwayMachine, type GangwayMachineId, MachineWay } from "./contract.ts";
import { serveMachineForwards } from "./forwards.ts";
import { MachineList, serveMachineList } from "./list.ts";

export function serveMachines(host: FacetHost<PiRoamPrincipal>): void {
	serveMachineList(host);
	serveMachineChannels(host);
	serveMachineForwards(host);
	thingServer(host, GangwayMachine, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(MachineList, {})).made({ machine: thing, id: input.id }, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
			await (await ctx.get(MachineList, {})).gone({ machine: thing }, ctx);
		},
	});
	host.serve(
		MachineWay,
		({ workspace, machine }, principal, _admitted, self) => {
			const channels = self.get(MachineChannels, {});
			return {
				way: async (ctx) => {
					if (principal.kind !== "worker") throw new Error("gangway: a session's own agents only");
					return channels.way({ workspace, session: principal.session, machine }, ctx);
				},
			};
		},
		// What it gets is a ticket. Whether its agents may work on the machine is asked when that is used (`channels.ts`).
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? ADMITTED : NO_WORKER) },
	);
	contribute(host, gangwayPlugin.id("machine-hosts"), (self) => {
		const parts = { connection: self.get(Connection, {}), list: self.get(MachineList, {}) };
		self.contribute(MachineHosts, {
			kind: GangwayMachine.name,
			connect: (thing, context) => {
				// Pi asks each kind only for its own.
				const machine = thing as GangwayMachineId;
				// It connects anew by itself, long after whoever asked first is gone.
				return connect(
					machine,
					(token, events) => channelTo(parts, machine, token, events, BACKGROUND_CONTEXT),
					context,
				);
			},
		});
		// The list is followed as long as the plugin runs, looked at or not.
	});
}

/** Pi's own client for pi-env over `transport`, which is all that is ours here. */
async function connect(
	machine: GangwayMachineId,
	transport: (token: string, events: TransportEvents) => Promise<Transport>,
	context: Context,
): Promise<MachineConnection> {
	const connection = new Client({ transport });
	const http = connectionFetch(connection);
	const close = () => {
		http.close();
		connection.close();
	};
	try {
		const info = await connection.info(context.abortSignal);
		const env = new RemoteExecutionEnv({ connection, id: filesOf(machine), cwd: "/" });
		// As the machine itself writes it: `HOME` may lead there through a link.
		const home = await placedFolder(env, info.home, context);
		if (!home.ok) throw home.error;
		return {
			host: {
				env,
				home: home.value,
				hidden: [],
				platform: info.os === "windows" ? "windows" : "posix",
				uploads: remoteUploadsDir(info),
				fetch: http.fetch,
				terminals: keptTerminals(connection),
			},
			close,
		};
	} catch (error) {
		close();
		throw error;
	}
}

const ADMITTED: Admission<Record<string, never>> = allow({});
const NO_WORKER: Admission<never> = deny("gangway: a session's own agents only");

// Machines in a session's worker: one connection to each, for its agents' files, commands, programs and requests. It goes
// over the server's local socket, so the worker never sees the hub's secret.

import { connect } from "node:net";
import {
	contribute,
	type FacetHost,
	type FacetSelf,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	Connection,
	type ConnectionFetch,
	connectionFetch,
	openProcess,
	RemoteExecutionEnv,
	remoteUploadsDir,
	type Transport,
	type TransportEvents,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ownContext } from "../live.ts";
import { gangwayPlugin } from "../plugin.ts";
import { filesOf, GangwayMachine, type GangwayMachineId, MachineWay, type Way } from "./contract.ts";

type Kept = { readonly way: Way; readonly connection: Connection; readonly http: ConnectionFetch };

export function machinesInWorker(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): void {
	thingHarness(self, GangwayMachine);
	contribute(host, gangwayPlugin.id("machine-envs"), (part) => {
		const live = ownContext(part);
		/** Asked as this worker, and not as whoever wants to work there: Pi's MCP servers want to without a turn of an agent's. */
		const wayTo = async (machine: GangwayMachineId, workspace: WorkspaceId): Promise<Way> => {
			const ctx = await live;
			const machines = await ctx.get(MachineWay, { workspace, machine });
			try {
				return await machines.way(ctx);
			} finally {
				machines.release();
			}
		};
		const all = part.open(
			async () => new Connections(wayTo),
			(opened) => opened.close(),
		);
		/** Pi asks each kind only for its own machines. */
		const to = (machine: string, workspace: WorkspaceId) => all.value.to(machine as GangwayMachineId, workspace);
		part.contribute(MachineEnvs, [
			{
				kind: GangwayMachine.name,
				env: async (machine, workspace, { folder }) => {
					const { connection } = await to(machine, workspace);
					return new RemoteExecutionEnv({ connection, id: filesOf(machine as GangwayMachineId), cwd: folder });
				},
				process: async (machine, workspace, { folder }, options) =>
					openProcess((await to(machine, workspace)).connection, { ...options, cwd: folder }),
				fetch: async (machine, workspace, input, init) => (await to(machine, workspace)).http.fetch(input, init),
				uploads: async (machine, workspace, context) =>
					remoteUploadsDir(await (await to(machine, workspace)).connection.info(context.abortSignal)),
			},
		]);
	});
}

class Connections {
	readonly #wayTo: (machine: GangwayMachineId, workspace: WorkspaceId) => Promise<Way>;
	readonly #kept = new Map<GangwayMachineId, Kept>();
	#closed = false;

	constructor(wayTo: (machine: GangwayMachineId, workspace: WorkspaceId) => Promise<Way>) {
		this.#wayTo = wayTo;
	}

	/**
	 * The connection to `machine`. The server is asked each time, so agents that may no longer work there are refused, and
	 * a server that started anew gets a new connection.
	 */
	async to(machine: GangwayMachineId, workspace: WorkspaceId): Promise<Kept> {
		const way = await this.#wayTo(machine, workspace);
		if (this.#closed) throw new Error("gangway: this session's worker ends");
		const kept = this.#kept.get(machine);
		if (kept?.way.socket === way.socket && kept.way.ticket === way.ticket) return kept;
		if (kept !== undefined) end(kept);
		const connection = new Connection({ transport: (token, events) => through(way, token, events) });
		const made = { way, connection, http: connectionFetch(connection) };
		this.#kept.set(machine, made);
		return made;
	}

	close(): void {
		this.#closed = true;
		for (const kept of this.#kept.values()) end(kept);
	}
}

function end({ http, connection }: Kept): void {
	http.close();
	connection.close();
}

/** pi-env's bytes over the server's local socket (`channels.ts`), which says `ok` once the machine is there. */
function through({ socket: path, ticket }: Way, token: string, events: TransportEvents): Promise<Transport> {
	return new Promise((resolve, reject) => {
		const socket = connect(path);
		let head = Buffer.alloc(0);
		let open = false;
		socket.on("connect", () => socket.write(`${ticket} ${token}\n`));
		socket.on("data", (bytes: Buffer) => {
			if (open) return events.data(bytes);
			head = Buffer.concat([head, bytes]);
			const at = head.indexOf("\n");
			if (at < 0) return;
			open = true;
			resolve({ write: (data) => void socket.write(data), close: () => void socket.end() });
			if (head.byteLength > at + 1) events.data(head.subarray(at + 1));
		});
		// A close always follows.
		socket.on("error", () => {});
		socket.on("close", () => {
			reject(new Error("gangway: the machine can't be reached now. It may be offline, or removed at the hub"));
			if (open) events.end("the connection to the machine ended");
		});
	});
}

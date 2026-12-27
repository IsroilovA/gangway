// The one place where channels to machines open, with the hub's secret, which stays here. The server opens its own. A
// session's worker comes through a local socket, with a ticket for its session and one machine, and only while its agents
// may work there: each channel is watched as long as it is open, and closes when that ends.
//
// The socket is no wall between programs of the same user, who could read this Pi's vault as well.

import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	bool,
	type Context,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	type Reference,
	reportWarning,
	SessionId,
	until,
	WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { givesTo, type Transport, type TransportEvents } from "@earendil-works/pi-roam/v1/server";
import { Connection } from "../connection/connection.ts";
import { ownContext } from "../live.ts";
import { gangwayPlugin } from "../plugin.ts";
import { openChannel } from "./channel.ts";
import { GangwayMachineId, Way } from "./contract.ts";
import { MachineList } from "./list.ts";
import { worksOn } from "./rules.ts";

/** Who works where. */
const Holder = obj({ workspace: WorkspaceId, session: SessionId, machine: GangwayMachineId });

/** Server code of this plugin only. It checks no caller. */
export const MachineChannels = gangwayPlugin.local("machine-channels", {
	version: 1,
	params: {},
	members: { way: method(Holder, Way) },
});

/** Whether a session's agents may work on a machine now. */
const Working = gangwayPlugin.local("working", {
	version: 1,
	params: { workspace: WorkspaceId, session: SessionId, machine: GangwayMachineId },
	members: { works: bool() },
});

/** A channel of `connection` to `machine`, opened with what the two know now. */
export async function channelTo(
	{
		connection,
		list,
	}: { readonly connection: Reference<typeof Connection>; readonly list: Reference<typeof MachineList> },
	machine: GangwayMachineId,
	token: string,
	events: TransportEvents,
	context: Context,
): Promise<Transport> {
	const joined = await connection.membership({}, context);
	const id = new Map(Object.entries(list.ids.value)).get(machine);
	if (joined === null || id === undefined) throw new Error("gangway: this Pi has no such machine");
	return openChannel(joined, id, token, events, context.abortSignal);
}

/** The longest first line: a ticket and pi-env's token. */
const LINE_MAX = 200;

export function serveMachineChannels(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Working, ({ workspace, session, machine }, self) => {
		const caller = { kind: "agent", session } as const;
		return { works: self.derive([givesTo(self, workspace, caller)], ([given]) => worksOn(given, machine, caller)) };
	});
	host.serve(MachineChannels, (_params, self) => {
		const parts = { connection: self.get(Connection, {}), list: self.get(MachineList, {}) };
		const tickets = new Map<string, HolderOf>();
		const live = ownContext(self);

		const serve = async (client: Socket): Promise<void> => {
			const left = new AbortController();
			client.on("error", () => client.destroy());
			client.on("close", () => left.abort());
			const { line, rest } = await firstLine(client);
			const [ticket = "", token = ""] = line.split(" ");
			const holder = tickets.get(ticket);
			if (holder === undefined || !/^[0-9a-f]{1,64}$/.test(token)) return void client.destroy();
			const own = await live;
			const ctx = withAbortSignal(left.signal, own);
			let working: Reference<typeof Working> | undefined;
			try {
				working = await own.get(Working, holder);
				if (!working.works.value) return void client.destroy();
				const events = {
					data: (bytes: Uint8Array) => void client.write(bytes),
					log: () => {},
					end: () => client.end(),
				};
				const channel = await channelTo(parts, holder.machine, token, events, ctx);
				client.write("ok\n");
				if (rest.length > 0) channel.write(rest);
				client.on("data", (bytes: Buffer) => channel.write(bytes));
				client.resume();
				// Until the worker leaves, or its agents may no longer work there.
				await until(working.works, (now) => !now, ctx).catch(() => {});
				channel.close();
			} catch (error) {
				// The worker learns that there is no channel. Why is for the log: it may name the hub.
				if (!left.signal.aborted)
					reportWarning(`gangway: ${error instanceof Error ? error.message : "failed"}`, ctx);
			} finally {
				client.destroy();
				working?.release();
			}
		};

		const local = self.open(
			() => LocalSocket.start((client) => void serve(client).catch(() => client.destroy())),
			(opened) => opened.end(),
		);
		return {
			way: async (holder) => {
				const known = [...tickets].find(([, each]) => same(each, holder))?.[0];
				const ticket = known ?? randomBytes(32).toString("hex");
				tickets.set(ticket, holder);
				return { socket: local.value.path, ticket };
			},
		};
	});
}

type HolderOf = { readonly workspace: WorkspaceId; readonly session: SessionId; readonly machine: GangwayMachineId };

const same = (one: HolderOf, other: HolderOf): boolean =>
	one.session === other.session && one.machine === other.machine && one.workspace === other.workspace;

/** The first line that `client` sends, and what came after it. It is paused then. */
function firstLine(client: Socket): Promise<{ readonly line: string; readonly rest: Uint8Array }> {
	return new Promise((resolve) => {
		let head = Buffer.alloc(0);
		const read = (bytes: Buffer) => {
			head = Buffer.concat([head, bytes]);
			const end = head.indexOf("\n");
			if (end < 0 && head.byteLength > LINE_MAX) client.destroy();
			if (end < 0) return;
			client.off("data", read);
			client.pause();
			resolve({ line: head.toString("utf8", 0, end), rest: head.subarray(end + 1) });
		};
		client.on("data", read);
	});
}

/** A socket in a folder that only this user can enter. */
class LocalSocket {
	readonly path: string;
	readonly #folder: string | undefined;
	readonly #server: Server;
	readonly #clients = new Set<Socket>();

	private constructor(path: string, folder: string | undefined, serve: (client: Socket) => void) {
		this.path = path;
		this.#folder = folder;
		this.#server = createServer((client) => {
			this.#clients.add(client);
			client.on("close", () => this.#clients.delete(client));
			serve(client);
		});
	}

	static async start(serve: (client: Socket) => void): Promise<LocalSocket> {
		const windows = process.platform === "win32";
		// Short: macOS takes about 100 characters for the whole path.
		const folder = windows ? undefined : await mkdtemp(join(tmpdir(), "gangway-"));
		const path =
			folder === undefined ? `\\\\.\\pipe\\gangway-${randomBytes(16).toString("hex")}` : join(folder, "machines");
		const opened = new LocalSocket(path, folder, serve);
		await new Promise<void>((resolve, reject) => {
			opened.#server.once("error", reject);
			opened.#server.listen(path, resolve);
		});
		return opened;
	}

	async end(): Promise<void> {
		for (const client of this.#clients) client.destroy();
		await new Promise<void>((resolve) => this.#server.close(() => resolve()));
		if (this.#folder !== undefined) await rm(this.#folder, { recursive: true, force: true });
	}
}

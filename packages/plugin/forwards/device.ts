// The dev servers of the computer this Pi runs on: which of its ports have an address at the hub. One for each port.
// While another plugin carries them, as Pi's own does through Radius with remote access on, we leave them to it, and the
// address of this Pi's invite links too: Pi has one of each.

import { randomInt } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	contribute,
	type FacetHost,
	int,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	type Forward,
	ForwardId,
	ForwardName,
	type MachineForwards,
	Opened,
	Port,
} from "@earendil-works/pi-roam/v1/ports";
import { OneThing, type PublicAddress, PublicAddresses, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type ForwardCarrier, ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import { forwardAt, INVITE_PATH } from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import { Connection } from "../connection/connection.ts";
import { messages } from "../messages.ts";
import { gangwayPlugin } from "../plugin.ts";
import { carrierOf } from "./carrier.ts";

/** As pi-env allows on a machine. */
const FORWARDS_MAX = 50;

const Row = obj({ forward: ForwardId, port: int(), name: str(), opened: Opened });
type Row = Static<typeof Row>;

const Stored = gangwayPlugin.document("forwards", {
	schema: obj({ rows: arr(Row) }),
	version: 1,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ rows: [] }),
});

/** Server code of this plugin only. It checks no caller. The link asks it where a forward leads. */
export const DeviceForwards = gangwayPlugin.local("device-forwards", {
	version: 1,
	params: {},
	members: {
		/** By port. */
		rows: arr(Row),
		open: method(obj({ port: Port, name: opt(ForwardName), opened: Opened }), Row),
		close: method(obj({ forward: ForwardId })),
	},
});

export function serveDeviceForwards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DeviceForwards, (_params, self) => {
		const stored = self.document(Stored);
		const runtime = self.registry(ServerRuntime);
		return {
			rows: self.derive([stored], ([{ rows }]) => [...rows].sort((one, other) => one.port - other.port)),
			open: async ({ port, name, opened }) => {
				if (port === runtime.value.listening()?.port)
					throw cannot("this is Pi's own port: forward another", messages.message("ownPort"));
				const fresh: Row = { forward: newId(), port, name: name ?? "", opened };
				let row = fresh;
				await stored.change(({ rows }) => {
					const there = rows.find((each) => each.port === port);
					if (there === undefined && rows.length >= FORWARDS_MAX)
						throw cannot(
							`${FORWARDS_MAX} ports are forwarded already: close one first`,
							messages.message("tooManyForwards"),
						);
					if (there === undefined) rows.push(fresh);
					else if (name !== undefined) there.name = name;
					row = { ...(there ?? fresh) };
				}, BACKGROUND_CONTEXT);
				return row;
			},
			close: async ({ forward }) => {
				await stored.change((draft) => {
					draft.rows = draft.rows.filter((each) => each.forward !== forward);
				}, BACKGROUND_CONTEXT);
				return null;
			},
		};
	});
	contribute(host, gangwayPlugin.id("device-carrier"), (self) => {
		const device = self.get(DeviceForwards, {});
		const { stands } = self.get(Connection, {});
		/** This Pi's own address at the hub, from which the others are made. */
		const origin = self.derive([stands], ([now]) => (now.kind === "connected" ? now.address : null));
		const now = self.derive(
			[device.rows, origin],
			([rows, at]): MachineForwards => ({ status: { kind: "ready" }, forwards: rows.map((row) => shown(row, at)) }),
		);
		const carrier = carrierOf({
			kind: ThisDevice.name,
			watched: async () => ({ now, release: () => {} }),
			read: async () => now.value,
			open: async (_machine, { port, name, opened }, context) =>
				shown(await device.open({ port, opened, ...(name === undefined ? {} : { name }) }, context), origin.value),
			close: async (_machine, forward, context) => void (await device.close({ forward }, context)),
		});
		const ours = self.writable<readonly ForwardCarrier[]>([]);
		self.contribute(ForwardCarriers, ours);
		const links = self.writable<PublicAddress | null>(null);
		self.contribute(PublicAddresses, links);
		const all = self.registry(ForwardCarriers);
		const things = self.get(OneThing, { kind: ThisDevice.name });
		self.onLive(async (ctx) => {
			// Pi takes one carrier for each kind, and ours may stand before the other. So it is found before ours is there.
			const other = all.value.get(ThisDevice.name)?.value;
			let carries = false;
			const decide = () => {
				const base = carries ? null : origin.value;
				ours.set(base === null ? [] : [carrier]);
				links.set(base === null ? null : { kind: "relay", base, joinUrl: base + INVITE_PATH.slice(0, -1) });
			};
			const heard = (value: unknown) => {
				// What a carrier says of a machine is this.
				carries = (value as MachineForwards).status.kind === "ready";
				decide();
			};
			const following = await other?.follow(
				things.thing.value as MachineId,
				{ advance: (call) => call.kind === "value" && heard(call.value), end: () => {} },
				ctx,
			);
			if (following !== undefined) heard(following.value);
			try {
				for (;;) {
					const at = origin.value;
					decide();
					await until(origin, (now) => now !== at, ctx);
				}
			} finally {
				following?.detach();
			}
		});
	});
}

const shown = (row: Row, origin: string | null): Forward => ({
	...row,
	public: false,
	url: origin === null ? null : forwardAt(origin, row.forward),
	publicUrl: null,
});

/** In its address, so it can't be guessed. Nobody but the owner gets in all the same. */
const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const newId = (): ForwardId =>
	Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("") as ForwardId;

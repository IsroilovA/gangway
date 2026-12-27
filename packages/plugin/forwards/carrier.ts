// What our two carriers of dev servers have in common. Pi asks a carrier for the forwards of one machine, opens and
// closes them there, and follows what changes (`ForwardCarriers`).

import type { Context, KindName, Watchable } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { MachineForwards } from "@earendil-works/pi-roam/v1/ports";
import type { ForwardCarrier } from "@earendil-works/pi-roam/v1/server/ports";
import { cannot } from "../cannot.ts";
import { messages } from "../messages.ts";

type Parts = Pick<ForwardCarrier, "read" | "open" | "close"> & {
	readonly kind: KindName;
	/** The forwards of `machine` from now on, until `release`. */
	readonly watched: (
		machine: MachineId,
		context: Context,
	) => Promise<{ readonly now: Watchable<MachineForwards>; readonly release: () => void }>;
};

/** Ours are the owner's alone: a public address is refused, and said to be. */
export function carrierOf({ kind, watched, read, open, close }: Parts): ForwardCarrier {
	const noPublic = () => cannot("no public addresses here: leave out `public`", messages.message("noPublic"));
	return {
		kind,
		follow: async (machine, observer, context) => {
			const { now, release } = await watched(machine, context);
			const watch = await now.watch(context);
			watch.start(async (call, ctx) => observer.advance(call, ctx));
			return {
				value: watch.value,
				detach: () => {
					void watch.stop();
					release();
				},
			};
		},
		read,
		open: async (machine, request, context) => {
			if (request.public) throw noPublic();
			return open(machine, request, context);
		},
		setPublic: async (machine, { forward, public: wanted }, context) => {
			if (wanted) throw noPublic();
			const found = (await read(machine, context)).forwards.find((each) => each.forward === forward);
			if (found === undefined) throw cannot("this port isn't forwarded", messages.message("noForward"));
			return found;
		},
		close,
	};
}

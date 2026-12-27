// The plugin on the server: the connection to the hub, the thing that shows and changes it in
// Settings, the people let in by email, the pages agents publish, the hub's machines, and the dev servers here.

import { type Ctx, defineFacet, forbidden, type PersonId, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Connection, serveConnection } from "./connection/connection.ts";
import { GangwayConnection } from "./contract.ts";
import { serveDeviceForwards } from "./forwards/device.ts";
import { serveMachines } from "./machines/server.ts";
import { messages } from "./messages.ts";
import { servePages } from "./pages/server.ts";
import { GangwayPeople } from "./people/contract.ts";
import { GuestList, serveGuestList } from "./people/guest-list.ts";

export default defineFacet((host) => {
	serveGuestList(host);
	serveDeviceForwards(host);
	serveConnection(host);
	serveMachines(host);
	servePages(host);
	host.serve(
		GangwayPeople,
		(_params, _principal, _admitted, self) => {
			const list = self.get(GuestList, {});
			const { stands } = self.get(Connection, {});
			return {
				guests: list.guests,
				hub: self.derive([stands], ([now]) => (now.kind === "connected" ? now.hub : null)),
				add: (args, ctx) => list.add(args, ctx),
				remove: (args, ctx) => list.remove(args, ctx),
			};
		},
		{ admit: admitOwner },
	);
	thingServer(host, GangwayConnection, {
		implement: ({ caller, self }) => {
			const connection = self.get(Connection, {});
			const runtime = self.registry(ServerRuntime);
			/** Connecting opens the whole Pi to someone. An Admin may do much, but this is the owner's. */
			const asOwner = async (ctx: Ctx<PiRoamPrincipal>, act: () => Promise<null>): Promise<null> => {
				if (caller.kind !== "person" || !(await isOwner(caller.person, ctx)))
					throw forbidden("gangway: only an owner may", { message: messages.message("ownerOnly") });
				return act();
			};
			return {
				connection: () => connection.stands,
				device: () => self.derive([runtime], ([now]) => now.machine.hostname.replace(/\.local$/, "")),
				connect: (args, ctx) => asOwner(ctx, () => connection.connect(args, ctx)),
				cancel: (args, ctx) => asOwner(ctx, () => connection.cancel(args, ctx)),
				disconnect: (args, ctx) => asOwner(ctx, () => connection.disconnect(args, ctx)),
			};
		},
	});
});

async function isOwner(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	// The key reads the person's id alone.
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ kind: "person", person, name: "" }) });
	return access.owner.value;
}

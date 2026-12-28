// Ends the sign-ins this Pi gave people through the hub once those at the hub are over: signed out there, everywhere, or
// run out. Pi's own would last for 400 days without use, and a lost phone be told of everything for as long.

import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Connection } from "../connection/connection.ts";
import { OWNER } from "../connection/identity.ts";
import { keepUp } from "../keep-up.ts";
import { gangwayPlugin } from "../plugin.ts";
import { PROVIDERS } from "./guests.ts";
import type { Standing } from "./standing.ts";

/** Far more than there are. */
const ROWS_MAX = 100_000;

export function serveSignIns(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, gangwayPlugin.id("end-sign-ins"), (self) => {
		const { standing } = self.get(Connection, {});
		self.onLive((ctx) =>
			keepUp(
				standing,
				(now) => endOlder(now, ctx),
				(error) => reportError("gangway: ending sign-ins that are over at the hub", error, ctx),
				ctx,
			),
		);
	});
}

/** An admission has none at the hub, and Pi's own are none of its business. */
async function endOlder({ owner, guests }: Standing, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { rows, revoke } = await ctx.get(SignIns, {});
	for (const provider of [OWNER, PROVIDERS.email]) {
		const { items } = await rows.ofProvider.page({ provider }, ROWS_MAX, ctx);
		for (const { signIn, subject, principal, createdAt } of items) {
			const from = provider === OWNER ? owner : guests[subject];
			// Someone the hub doesn't name joined just now, or isn't let in anyway.
			if (principal.kind === "person" && from !== undefined && createdAt <= from)
				await revoke({ person: principal.person, signIn }, ctx);
		}
	}
}

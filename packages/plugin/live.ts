import { type Ctx, type PiRoamPrincipal, untilAborted } from "@earendil-works/pi-roam/v1";

type Live = { readonly onLive: (run: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>) => void };

/** The context of `self`, good for as long as that runs: for what goes on after whoever asked for it is gone. */
export function ownContext(self: Live): Promise<Ctx<PiRoamPrincipal>> {
	const { promise, resolve } = Promise.withResolvers<Ctx<PiRoamPrincipal>>();
	self.onLive(async (ctx) => {
		resolve(ctx);
		await untilAborted(ctx);
	});
	return promise;
}

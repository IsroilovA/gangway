// Who may ask a Pi for what, and as whom. The rules everything asks: the lists of Pis, opening one, staying in it, and
// calling a webhook there.

import { isInvite, isPluginRoute, type Principal } from "@gangway/protocol";
import type { Someone } from "../../core/access.ts";
import { loadsInto, type Sent, saysOwnPage } from "../../core/sender.ts";
import type { Host } from "../hosts/hosts.ts";

/**
 * Whom `host` is told that someone is when they ask for `path`, or `undefined`: they may not. `isGuest`: whether the host
 * lets them in. Whom it doesn't may still use a link. A machine has no page of its own: only its dev servers open, and Pis
 * work on it.
 */
export function mayOpen({ owner, who }: Someone, host: Host, isGuest: boolean, path: string): Principal | undefined {
	if (host.kind !== "pi") return undefined;
	if (owner) return { kind: "owner" };
	if (isGuest) return { kind: "guest", who };
	return isInvite(path) ? { kind: "joining", who } : undefined;
}

/**
 * Whom `host` is told that a request at its address `origin` is from when it wasn't let in as anyone's: nobody, for a
 * plugin's webhook. Which routes are one, the Pi knows. `undefined`: it stays refused. A page load goes through the door,
 * and a Pi's own page has to hear that its visit is over.
 */
export function mayCall(request: Sent & { readonly url?: string }, host: Host, origin: string): Principal | undefined {
	if (host.kind !== "pi" || !isPluginRoute(request.url ?? "/")) return undefined;
	return loadsInto(request) !== undefined || saysOwnPage(request, origin) ? undefined : { kind: "nobody" };
}

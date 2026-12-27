// Who may open which Pi. The one rule everything asks: the lists of Pis, opening one, and staying in it.

import { isInvite, type Principal } from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import type { Host } from "../hosts/hosts.ts";

/**
 * Whom `host` is told that `person` is when they ask for `path`, or `undefined`: they may not. `isGuest`: whether the host
 * lets them in. Whom it doesn't may still use a link. A machine has no page of its own: only its dev servers open, and Pis
 * work on it.
 */
export function mayOpen({ owner, email }: Person, host: Host, isGuest: boolean, path: string): Principal | undefined {
	if (host.kind !== "pi") return undefined;
	if (owner) return { kind: "owner" };
	if (isGuest) return { kind: "guest", email };
	return isInvite(path) ? { kind: "joining", email } : undefined;
}

// Who may open which Pi. The one rule everything asks: the lists of Pis, opening one, and staying in it.

import type { Principal } from "@gangway/protocol";
import type { Person } from "../../core/access.ts";
import type { Host } from "../hosts/hosts.ts";

/**
 * Whom `host` is told that `person` is, or `undefined`: they may not open it. `guest`: what the host calls them, if it
 * lets them in. A machine has no page of its own: only its dev servers open, and Pis work on it.
 */
export function mayOpen(person: Person, host: Host, guest: string | undefined): Principal | undefined {
	if (host.kind !== "pi") return undefined;
	if (person.owner) return { kind: "owner" };
	return guest === undefined ? undefined : { kind: "guest", id: guest };
}

// What the list of published pages and its server share.

import type { PageInfo } from "@gangway/protocol";

/** A page in the owner's list. `pi`: who made it, unless that was removed: then nobody can change it, but it stays. */
export type Published = PageInfo & { readonly pi: string | null };

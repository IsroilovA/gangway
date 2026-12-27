// Which address a request came to: the hub's own, one of those below the domain, or none of ours.

import type { Settings } from "./settings.ts";

type Addresses = Pick<Settings, "hub" | "domain">;

export type Place =
	| { readonly kind: "hub" }
	/** `label`: the first part of the name, whole. `family`: what stands before its `--`, or nothing, as at a Pi's. */
	| { readonly kind: "site"; readonly family: string; readonly label: string };

/** `mac`, `page--3f9c` or `fwd--mac--7k2p`: `--` parts a family from the rest. No host's label has one. */
const LABEL = /^(?:([a-z0-9]+)--)?[a-z0-9]+(?:--?[a-z0-9]+)*$/;

/**
 * The hub's address by the name `localhost`, for a hub that is for this computer alone. pi-env takes no other name
 * without https, not even `hub.localhost`.
 */
export function plainAddress({ hub }: Pick<Settings, "hub">): string {
	const url = new URL(hub);
	if (url.protocol === "http:") url.hostname = "localhost";
	return url.origin;
}

/** The place `host` names, a request's `Host` header. `undefined`: not ours, so nothing answers there. */
export function placeOf(addresses: Addresses, host: string | undefined): Place | undefined {
	const hub = new URL(addresses.hub);
	const asked = host?.toLowerCase();
	if (asked === hub.host || asked === new URL(plainAddress(addresses)).host) return { kind: "hub" };
	const end = `.${addresses.domain}${hub.port === "" ? "" : `:${hub.port}`}`;
	if (asked === undefined || !asked.endsWith(end)) return undefined;
	const label = asked.slice(0, -end.length);
	const parts = label.length > 63 ? null : LABEL.exec(label);
	return parts === null ? undefined : { kind: "site", family: parts[1] ?? "", label };
}

/** The origin at `label`. */
export function addressOf(addresses: Addresses, label: string): string {
	const hub = new URL(addresses.hub);
	return `${hub.protocol}//${label}.${addresses.domain}${hub.port === "" ? "" : `:${hub.port}`}`;
}

/** `to` as a path and query at `origin`, or `/`: it never leads anywhere else. */
export function pathAt(origin: string, to: string | null | undefined): string {
	if (!to?.startsWith("/") || to.length > 8192 || !URL.canParse(to, origin)) return "/";
	const url = new URL(to, origin);
	// Two slashes would be read as another address once this stands alone.
	return url.origin === origin && !url.pathname.startsWith("//") ? url.pathname + url.search : "/";
}

// Dev servers: a program that listens on a port of a host, at an address of its own beside the host's. The host knows
// which there are. The hub knows only how their addresses are made, which is also pi-env's way.

import { text } from "./check.ts";

/** What such an address starts with. */
export const FORWARD_FAMILY = "fwd";

/** The host's own name for a forward. */
export const ForwardId = text({ min: 1, max: 24, pattern: /^[a-z0-9]+$/ });

/** The host's label and the forward in the label of an address, or `undefined`. */
export function forwardIn(label: string): { readonly host: string; readonly forward: string } | undefined {
	const [family, host, forward, ...more] = label.split("--");
	if (family !== FORWARD_FAMILY || !host || more.length > 0 || !ForwardId(forward)) return undefined;
	return { host, forward };
}

/** The address of `forward` at a host whose own address is `origin`. */
export function forwardAt(origin: string, forward: string): string {
	const { protocol, host } = new URL(origin);
	const dot = host.indexOf(".");
	return `${protocol}//${FORWARD_FAMILY}--${host.slice(0, dot)}--${forward}${host.slice(dot)}`;
}

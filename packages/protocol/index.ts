// What a hub and a host (a Pi with the plugin) say to each other. Types, checks and the arithmetic both ends share:
// no I/O, no dependencies and no state of its own, since the plugin gets a copy of it in each of its parts. One of
// them runs in the browser, so nothing of Node's is used while it loads.
//
// The messages and frames have the shape of pi-env's relay protocol (`pi-server.host.v5`), so that the hub's one relay
// can carry machines too. The protocol's name is our own: we may add to it without breaking a machine.

export * from "./addresses.ts";
export * from "./check.ts";
export * from "./flow.ts";
export * from "./forwards.ts";
export * from "./frames.ts";
export * from "./headers.ts";
export * from "./heartbeat.ts";
export * from "./join.ts";
export * from "./machines.ts";
export * from "./messages.ts";
export * from "./pages.ts";
export * from "./pairing.ts";
export * from "./people.ts";
export * from "./pi-env.ts";
export * from "./pis.ts";

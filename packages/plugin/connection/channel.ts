// A channel of the link as the link sees it, and the link as a channel sees it.

import { ALL } from "node:dns";
import type { ChannelOpen, HostMessage } from "../../protocol/index.ts";

/** What the hub says about a channel. After `close`, nothing more. A WebSocket's data goes over a socket of its own. */
export type Channel = {
	readonly data?: (payload: Uint8Array) => void;
	readonly end?: () => void;
	readonly credit?: (bytes: number) => void;
	/** The hub ended it, or the link is gone. */
	readonly close: () => void;
};

/** What a channel says to the hub. */
export type ChannelLink = {
	readonly data: (payload: Uint8Array) => void;
	readonly end: () => void;
	/** Whether it went: the hub refuses one that is too large. */
	readonly say: (message: Without<HostMessage, "version" | "connection_id">) => boolean;
	/** The channel is over, and the link forgets it. */
	readonly finished: () => void;
};

/** A program on this computer. Pi listens on the first address, and other programs on one of the two behind the name. */
export type Target = { readonly host: "127.0.0.1" | "localhost"; readonly port: number };

/**
 * For Node to try both. By itself it leaves out `::1` on a computer without another IPv6 address, as many a server is, and
 * some programs listen on that one alone.
 */
export const BOTH = { hints: ALL };

/** A request to carry there: what the hub said, and the headers for that program. */
export type Carried = Target & {
	readonly open: ChannelOpen;
	readonly headers: readonly (readonly [string, string])[];
};

type Without<T, K extends string> = T extends { readonly connection_id: string } ? Omit<T, K> : never;

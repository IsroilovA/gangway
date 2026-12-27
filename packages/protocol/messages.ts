// The control messages of a link, as JSON texts. The hub opens channels, the host answers them.
// Each browser WebSocket gets a socket of its own from the host to the hub, which names its channel.

import { type Checked, either, list, object, one, optional, pair, parsed, text, whole } from "./check.ts";
import { ForwardId } from "./forwards.ts";
import { Machines } from "./machines.ts";
import { Email } from "./people.ts";
import type { PI_ENV_OWNER } from "./pi-env.ts";

/** The WebSocket subprotocol of a Pi's link. */
export const HOST_PROTOCOL = "gangway.host.v1";

/** The subprotocol of the socket a host opens for one WebSocket channel. */
export const CHANNEL_PROTOCOL = "gangway.channel.v1";

/** The largest message a WebSocket channel passes, as Pi's own relays allow. */
export const CHANNEL_MESSAGE_MAX = 32 * 1024 * 1024;

/** How long a host has to open its socket for a WebSocket channel. */
export const CHANNEL_OPEN_MS = 15_000;

/** The largest control message a host sends, in bytes: pi-env's limit. A larger answer head fails its channel only. */
export const HOST_CONTROL_MAX = 16 * 1024;

/** Where a host connects its link, and its sockets for WebSocket channels. As pi-env asks for them. */
export const linkPath = <H extends string>(host: H) => `/v1/servers/${host}/connect` as const;
export const channelPath = <H extends string, C extends string>(host: H, channel: C) =>
	`/v1/servers/${host}/channels/${channel}` as const;

/** Why a channel or link ends, as WebSocket close codes. */
export const CLOSE = {
	normal: 1000,
	/** The other end said what the protocol doesn't know. The link starts afresh. */
	protocol: 1002,
	/** Whoever it was for may not have it, or no longer. */
	refused: 1008,
	failed: 1011,
	/** Another link of the same host took this one's place. */
	replaced: 1012,
} as const;

/** The reason a link closes with beside `CLOSE.replaced`. pi-env knows only this text. */
export const REPLACED = "Server host replaced";

/** The most headers in one head. */
const HEADERS_MAX = 256;

const ChannelId = text({ max: 36, pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/ });
const Headers = list(pair(text({ min: 1, max: 256 }), text({ max: 64 * 1024 })), { max: HEADERS_MAX });
export type Headers = Checked<typeof Headers>;

/** Who a channel is for. The hub says it, from its own sign-in, never from what a browser claims. */
export const Principal = either(
	object({ kind: one("owner") }),
	/** `joining`: the Pi doesn't let them in yet. They may use an invite link, and nothing else (`isInvite`). */
	object({ kind: one("guest", "joining"), email: Email }),
);
export type Principal = Checked<typeof Principal>;

export const RequestHead = object({
	method: text({ max: 16, pattern: /^[A-Z]+$/ }),
	path: text({ max: 16 * 1024, pattern: /^\/[\x21-\x7e]*$/ }),
	headers: Headers,
});
export type RequestHead = Checked<typeof RequestHead>;

const version = one(2);

const Beat = object({ version, type: one("ping", "pong") });
const Credit = object({
	version,
	type: one("credit"),
	connection_id: ChannelId,
	bytes: whole({ min: 1, max: Number.MAX_SAFE_INTEGER }),
});
const Close = object({
	version,
	type: one("connection_close"),
	connection_id: ChannelId,
	code: optional(whole({ min: 1000, max: 4999 })),
});
const Open = object({
	version,
	type: one("connection_open"),
	connection_id: ChannelId,
	kind: one("http", "ws"),
	principal: Principal,
	/** The origin the browser asked at: the host's address at the hub. */
	public_origin: text({ min: 1, max: 300 }),
	request: RequestHead,
	/** The dev server it is for. Without it, Pi itself. */
	forward: optional(ForwardId),
	/** An HTTP channel's window, each way. */
	window: optional(whole({ min: 1, max: 16 * 1024 * 1024 })),
});
const Response = object({
	version,
	type: one("response"),
	connection_id: ChannelId,
	status: whole({ min: 200, max: 599 }),
	headers: Headers,
});

/** For a Pi alone, and for no channel. */
const MachinesTold = object({ version, type: one("machines"), machines: Machines });

export type ChannelOpen = Checked<typeof Open>;
export type ChannelResponse = Checked<typeof Response>;
export type MachinesTold = Checked<typeof MachinesTold>;

const HubMessage = either(Beat, either(Credit, either(Close, either(Open, MachinesTold))));
export type HubMessage = Checked<typeof HubMessage>;

/**
 * What only a machine is told: a channel for a Pi and no browser, so without a request, and whom pi-env knows as its
 * owner.
 */
export type MachineMessage = Omit<ChannelOpen, "principal" | "public_origin" | "request"> &
	Partial<Pick<ChannelOpen, "public_origin" | "request">> & { readonly principal: Principal | typeof PI_ENV_OWNER };

export const HostMessage = either(Beat, either(Credit, either(Close, Response)));
export type HostMessage = Checked<typeof HostMessage>;

/** The channel a message of the hub's opens, whatever else it says: one we don't understand is refused by its id. */
const Opening = object({ type: one("connection_open"), connection_id: ChannelId });
export const openedChannel = (source: string): string | undefined => parsed(source, Opening)?.connection_id;

export const parseHubMessage = (source: string): HubMessage | undefined => parsed(source, HubMessage);
export const parseHostMessage = (source: string): HostMessage | undefined => parsed(source, HostMessage);

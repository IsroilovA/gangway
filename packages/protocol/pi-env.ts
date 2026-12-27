// What pi-env's own words are, where they differ from ours. It speaks `pi-server.host.v5`, made for Radius: the same
// messages and frames as a Pi's link (`messages.ts`), under other names. Tested with pi-env 1.12.

/** The subprotocols it asks for: of its link, and of the socket it opens for one WebSocket channel. */
export const PI_ENV_LINK = "pi-server.host.v5";
export const PI_ENV_CHANNEL = "pi-server.channel.v1";

/**
 * Whom it takes for its owner: exactly whom it was told of when it was enrolled. This hub has one owner, so these are
 * words and no ids.
 */
export const PI_ENV_OWNER = { kind: "user", id: "owner", organization_id: "gangway" } as const;

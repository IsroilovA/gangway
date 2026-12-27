// How this Pi tells the link's own requests from everyone else's. The link asks Pi at its local address like any program
// here could, so each request carries a secret that only this object knows: made at its start, never stored, never sent
// anywhere else. With it come the address the browser asked at, the hub, which may show this Pi in a frame, and who the
// hub says is asking. What a browser sent under these names was dropped.

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { HttpRelay, HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { type ChannelOpen, Principal, parsed } from "../../protocol/index.ts";
import { gangwayPlugin } from "../plugin.ts";
import { keptHeaders } from "./headers.ts";

/** What Pi calls requests that came this way. */
export const RELAY = gangwayPlugin.name;

const PREFIX = "x-gangway-";
const SECRET = `${PREFIX}secret`;
const ORIGIN = `${PREFIX}origin`;
const FRAMER = `${PREFIX}framer`;
const PRINCIPAL = `${PREFIX}principal`;

export class Mark {
	readonly #secret = Buffer.from(randomBytes(32).toString("hex"));

	/** For Pi's HTTP server: whether a request is the link's, the origin it was asked at and who may frame the answer. */
	readonly relay: HttpRelay = {
		name: RELAY,
		verify: ({ headers }) => {
			const given = Buffer.from(headers.get(SECRET) ?? "");
			if (given.length !== this.#secret.length || !timingSafeEqual(given, this.#secret)) return undefined;
			return { origin: headers.get(ORIGIN) ?? "", framer: headers.get(FRAMER) ?? "" };
		},
	};

	/** The browser's headers in `open` as the local request to `host` has them, and the marks. */
	headers(
		open: Pick<ChannelOpen, "request" | "public_origin" | "principal">,
		host: string,
		hub: string,
	): [string, string][] {
		const kept = keptHeaders(open.request.headers).filter(([name]) => name !== "cookie" && !name.startsWith(PREFIX));
		return [
			["host", host],
			...kept,
			// Pi asks who relayed a request only when it says that it was.
			["x-forwarded-host", new URL(open.public_origin).host],
			[SECRET, this.#secret.toString()],
			[ORIGIN, open.public_origin],
			[FRAMER, hub],
			[PRINCIPAL, encodeURIComponent(JSON.stringify(open.principal))],
		];
	}
}

/** Who is behind `request`. Only for one that `Mark.relay` verified: then the link wrote it, encoded as an email needs it. */
export function principalOf(request: HttpRequest): Principal | undefined {
	const said = request.headers.get(PRINCIPAL);
	return said === null ? undefined : parsed(decodeURIComponent(said), Principal);
}

// Every host that is connected now, and the way to each. In memory only: a host is online while its link is here.

import type { IncomingMessage, ServerResponse } from "node:http";
import { CLOSE, type PiTold, REPLACED, RequestHead } from "@gangway/protocol";
import type { WebSocket } from "ws";
import type { Log } from "../../core/log.ts";
import type { Upgrade } from "../../core/route.ts";
import { loadsInto } from "../../core/sender.ts";
import { carryRequest, type Unanswered } from "./http-channel.ts";
import { type Holder, Link, type Naming, type Opening, type SocketEvents, stands } from "./link.ts";
import { carrySocket } from "./socket-channel.ts";

/** Something to carry to a host: what it is told, whose it is, and who besides the host may show the answer in a frame. */
export type Carried = { readonly opening: Opening; readonly holder: Holder; readonly framer?: string };

/** Why nothing was carried. */
export type Failure = Unanswered | "offline" | "malformed";

/**
 * How long a host is waited for that just left, and any after the hub itself started: it is most likely on its way back,
 * after a restart. Refused at once, an open page of Pi's would ask again only seconds after the host came.
 */
const BACK_MS = 10_000;
/** A page load hears sooner that the host is offline. After three seconds Pi's service worker would show an empty page. */
const PAGE_BACK_MS = 2_000;
/** How many may wait for one host: each holds the start of its body in this hub. */
const WAITING_MAX = 512;
/** And how many of them are one person's, or all strangers' of a kind: no more than they may have open. */
const WAITING_MAX_EACH = 128;

/** Someone who waits for a host. `go`: it came, or they waited long enough. */
type Waiting = { readonly host: string; readonly who: string; readonly go: () => void };

type Parts = {
	readonly log: Log;
	/** A host has a new link, or none any more. */
	readonly onTurned: (host: string) => void;
};

export class Relay {
	readonly #log: Log;
	readonly #onTurned: Parts["onTurned"];
	readonly #links = new Map<string, Link>();
	/** When each host left. One that isn't here was last seen before the hub started. */
	readonly #left = new Map<string, number>();
	readonly #started = Date.now();
	readonly #waiting = new Set<Waiting>();

	constructor({ log, onTurned }: Parts) {
		this.#log = log;
		this.#onTurned = onTurned;
	}

	isOnline(host: string): boolean {
		return this.#links.has(host);
	}

	/** Takes `socket` as the link of `host`. One that was there ends: its Pi started anew before we noticed. */
	connect(host: string, socket: WebSocket, naming: Naming): void {
		const link = new Link(socket, naming, {
			broken: () => this.#log.info(`relay: host ${host} broke the protocol, and has to connect again`),
			gone: () => {
				if (this.#links.get(host) !== link) return;
				this.#links.delete(host);
				this.#left.set(host, Date.now());
				this.#onTurned(host);
			},
		});
		const before = this.#links.get(host);
		this.#links.set(host, link);
		before?.close(CLOSE.replaced, REPLACED);
		for (const each of this.#waiting) if (each.host === host) each.go();
		this.#onTurned(host);
	}

	/** Says something to a Pi that is for no channel. One that isn't here hears it when it comes (`onTurned`). */
	tell(host: string, message: PiTold): void {
		this.#links.get(host)?.tell(message);
	}

	/** Ends the link of `host`, if there is one, with all that is open on it. */
	disconnect(host: string, code: number, reason: string): void {
		const link = this.#links.get(host);
		if (link === undefined) return;
		this.#links.delete(host);
		link.close(code, reason);
		this.#onTurned(host);
	}

	/** Who waits for the host's own socket of a WebSocket channel. */
	pairing(host: string, channel: string): SocketEvents["paired"] | undefined {
		return this.#links.get(host)?.pairing(channel);
	}

	async carry(
		host: string,
		carried: Carried,
		exchange: { readonly request: IncomingMessage; readonly response: ServerResponse },
		fail: (why: Failure) => void,
	): Promise<void> {
		// A host takes only what the protocol allows, and would end the whole link over one visitor's odd request.
		if (!RequestHead(carried.opening.request)) return fail("malformed");
		const patience = loadsInto(exchange.request) !== undefined ? PAGE_BACK_MS : BACK_MS;
		const link = this.#links.get(host) ?? (await this.#back(host, carried.holder, patience));
		// They left meanwhile, which nobody would hear of any more.
		if (exchange.response.destroyed) return;
		if (link === undefined) return fail("offline");
		carryRequest(link, carried, exchange, fail);
	}

	async carrySocket(host: string, carried: Carried, upgrade: Upgrade): Promise<void> {
		const { request } = carried.opening;
		if (request !== undefined && !RequestHead(request)) return upgrade.refuse(400);
		const link = this.#links.get(host) ?? (await this.#back(host, carried.holder, BACK_MS));
		if (upgrade.socket.destroyed) return;
		if (link === undefined) return upgrade.refuse(503);
		carrySocket(link, carried, upgrade);
	}

	/** The link of a host that isn't here, if it comes within `patience` and `holder` may still have it then. */
	async #back(host: string, holder: Holder, patience: number): Promise<Link | undefined> {
		const wait = Math.min((this.#left.get(host) ?? this.#started) + BACK_MS - Date.now(), patience);
		if (wait <= 0) return undefined;
		const all = [...this.#waiting].filter((each) => each.host === host);
		const theirs = all.filter(({ who }) => who === holder.who);
		if (all.length >= WAITING_MAX || theirs.length >= WAITING_MAX_EACH) return undefined;
		const { promise, resolve: go } = Promise.withResolvers<void>();
		const waiting: Waiting = { host, who: holder.who, go };
		this.#waiting.add(waiting);
		// A hub that stops waits for nobody.
		const timer = setTimeout(go, wait).unref();
		await promise;
		clearTimeout(timer);
		this.#waiting.delete(waiting);
		return stands(holder) ? this.#links.get(host) : undefined;
	}

	/** Ends whatever is open to someone who may no longer have it. */
	recheck(): void {
		for (const link of this.#links.values()) link.recheck();
	}

	stop(): void {
		for (const host of [...this.#links.keys()]) this.disconnect(host, 1001, "The hub stops");
	}
}

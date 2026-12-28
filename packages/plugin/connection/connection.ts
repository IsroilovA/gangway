// This Pi's connection to a hub: the one owner of which hub it is, the secret for it, and how the link stands.
// Either a code waits for approval, or the link is kept, or nothing runs: one of them at a time (`work`).

import { setTimeout as sleep } from "node:timers/promises";
import {
	arr,
	BACKGROUND_CONTEXT,
	contribute,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	reportError,
	reportWarning,
	type Static,
	str,
	ThingId,
	union,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Http, OneThing, PageHeadScripts, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { RelayedIdentities, SignInProviders } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	approvalPath,
	GUESTS_MAX,
	type GuestReport,
	guestsPath,
	hostPath,
	type Machines,
	NAME_MAX,
	pathInPi,
	type RequestHead,
	type Who,
} from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import { ConnectionState, ConnectRequest, GangwayConnection, type LinkStatus } from "../contract.ts";
import { DeviceForwards } from "../forwards/device.ts";
import { keepUp } from "../keep-up.ts";
import { messages } from "../messages.ts";
import { Guests } from "../people/guests.ts";
import { Standing, standingOf } from "../people/standing.ts";
import { gangwayPlugin } from "../plugin.ts";
import { askHub, hubOrigin, nothing } from "./hub-api.ts";
import { identities, ownerProvider, signInScript } from "./identity.ts";
import { keepLink } from "./link.ts";
import { Mark } from "./mark.ts";
import { approved, giveUp, type Pairing, startPairing } from "./pairing.ts";

const Membership = obj({ hub: str(), host: str(), secret: str() });

/** Server code of this plugin only. It checks no caller. */
export const Connection = gangwayPlugin.local("connection-state", {
	version: 1,
	params: {},
	members: {
		stands: ConnectionState,
		/** What it takes to ask the hub for something as this Pi: for what else of the plugin does. */
		membership: method(obj({}), union([Membership, nul()])),
		/** The hub's computers as it last told: none without a hub, `null` until one did. */
		computers: union([arr(obj({ id: str(), name: str() })), nul()]),
		/** As the hub last told, `null` until it did. */
		standing: union([Standing, nul()]),
		connect: method(ConnectRequest),
		cancel: method(obj({})),
		disconnect: method(obj({})),
	},
});

/** The hub, this Pi's id and address there, and where its secret is in Pi's vault. */
const Joined = obj({ hub: str(), host: str(), address: str(), thing: ThingId, token: str() });
type Joined = Static<typeof Joined>;

const Stored = gangwayPlugin.document("connection", {
	schema: obj({ joined: union([Joined, nul()]) }),
	version: 1,
	persist: true,
	// One small value: a checkpoint each time keeps it a single row.
	checkpointWhen: () => true,
	initial: () => ({ joined: null }),
});

/** How long someone who used a link waits for the hub to hear of it. */
const REPORTED_MS = 15_000;

/** How soon a vault that failed is asked again. */
const VAULT_MS = 30_000;

type Work =
	| { readonly kind: "none" }
	| { readonly kind: "pairing"; readonly pairing: Pairing }
	| { readonly kind: "link"; readonly joined: Joined };

export function serveConnection(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Connection, (_params, self) => {
		const stored = self.document(Stored);
		const secrets = self.get(Secrets, {});
		const seeded = self.get(OneThing, { kind: GangwayConnection.name });
		const runtime = self.registry(ServerRuntime);
		const pairing = self.writable<Pairing | "expired" | "notKept" | null>(null);
		const link = self.writable<LinkStatus>("connecting");
		const { guests } = self.get(Guests, {});
		/** Whom the last report named that the hub took. */
		const told = self.writable<readonly string[]>([]);
		/** What the hub said its computers are, to this Pi as `host`. */
		const computers = self.writable<{ readonly host: string; readonly all: Machines } | null>(null);
		const standing = self.writable<Standing | null>(null);
		const { rows: forwards } = self.get(DeviceForwards, {});
		const router = self.registry(Http);
		const mark = new Mark();

		const joined = self.derive([stored], ([now]) => now.joined);
		// Its own value: a pairing that ends doesn't make it another, and so doesn't start the link anew.
		const linking = self.derive([joined], ([now]): Work | null =>
			now === null ? null : { kind: "link", joined: now },
		);
		const work = self.derive([linking, pairing], ([link, asked]): Work => {
			if (link !== null) return link;
			return asked === null || typeof asked === "string" ? { kind: "none" } : { kind: "pairing", pairing: asked };
		});

		self.contribute(Http, { relays: [mark.relay] });
		self.contribute(
			RelayedIdentities,
			identities(async (id, ctx) => {
				const patience = withAbortSignal(AbortSignal.timeout(REPORTED_MS), ctx);
				// Late, they go on all the same, and the hub lets them in once it knows.
				await until(told, (ids) => ids.includes(id), patience).catch(() => {});
			}),
		);
		self.contribute(SignInProviders, ownerProvider(messages.message("signedInThrough")));
		self.contribute(
			PageHeadScripts,
			self.derive([joined], ([now]) => signInScript(now?.address)),
		);

		/** What the hub should know of the people here, while it can be told. */
		const reported = self.derive([link, guests], ([status, all]): Who[] | null =>
			status === "online" ? all.map(({ who }) => who) : null,
		);

		/** Keeps the secret in the vault, and with it the membership: the link follows from that. */
		const join = async ({ hub, secret }: Pairing, given: { readonly host: string; readonly address: string }) => {
			const thing = seeded.thing.value;
			const token = await secrets.put({ thing, value: Buffer.from(secret) }, BACKGROUND_CONTEXT);
			await stored.change((draft) => {
				draft.joined = { hub, host: given.host, address: given.address, thing, token };
			}, BACKGROUND_CONTEXT);
			pairing.set(null);
		};

		/** Read once: it is in memory for the link anyway, and a vault may start a program for each answer. */
		let known: { readonly token: string; readonly secret: string } | undefined;
		const secretOf = async ({ thing, token }: Joined): Promise<string> => {
			if (known?.token === token) return known.secret;
			const read = (value: Uint8Array) => Buffer.from(value).toString("utf8");
			const secret = await withSecret(secrets, { thing, token }, read, BACKGROUND_CONTEXT);
			known = { token, secret };
			return secret;
		};

		/** As `secretOf`, however long the vault takes to answer: a locked keychain is unlocked at some time. */
		const secretOnce = async (now: Joined, signal: AbortSignal): Promise<string | undefined> => {
			while (!signal.aborted) {
				try {
					return await secretOf(now);
				} catch (error) {
					// This object ends, and took the vault along.
					if (signal.aborted) return undefined;
					// What it says is about the vault: no secret is in it.
					reportError("gangway: reading the hub's secret", error, BACKGROUND_CONTEXT);
					link.set("offline");
					await sleep(VAULT_MS, undefined, { signal }).catch(() => {});
				}
			}
			return undefined;
		};

		const run = async (now: Work, signal: AbortSignal): Promise<void> => {
			switch (now.kind) {
				case "none":
					return;
				case "pairing": {
					const given = await approved(now.pairing, signal);
					if (given !== undefined) await join(now.pairing, given);
					else if (!signal.aborted) pairing.set("expired");
					return;
				}
				case "link": {
					const { hub, host } = now.joined;
					// What another hub was told says nothing about this one.
					told.set([]);
					const secret = await secretOnce(now.joined, signal);
					if (secret === undefined) return;
					const report = (why: string) =>
						reportWarning(`gangway: not connected to the hub: ${why}`, BACKGROUND_CONTEXT);
					const port = () => runtime.value.listening()?.port;
					const forwarded = (id: string) => forwards.value.find(({ forward }) => forward === id)?.port;
					// `public` alone is for Pi's own pages. This is for senders elsewhere, and Pi runs it for nobody.
					const isWebhook = ({ method, path }: RequestHead) => {
						const route = router.value.route(method, pathInPi(path));
						return typeof route === "object" && route.crossSite;
					};
					const tell = async (all: readonly Who[]) => {
						if (all.length > GUESTS_MAX)
							reportWarning(`gangway: the hub lets in ${GUESTS_MAX} people, and no more`, BACKGROUND_CONTEXT);
						const body: GuestReport = { guests: all.slice(0, GUESTS_MAX) };
						const request = { method: "PUT", path: guestsPath(host), secret, body, answers: nothing } as const;
						if ((await askHub(hub, request, signal)).kind !== "answer") throw new Error("the hub didn't take it");
						told.set(body.guests.map(({ id }) => id));
					};
					const failed = () =>
						reportWarning("gangway: the hub didn't take the list of people", BACKGROUND_CONTEXT);
					await Promise.all([
						keepLink(
							{
								membership: { hub, host, secret },
								mark,
								port,
								forwarded,
								isWebhook,
								show: (status) => link.set(status),
								computers: (all) => computers.set({ host, all }),
								signIns: (told) => standing.set(standingOf(told)),
								report,
							},
							signal,
						),
						keepUp(reported, tell, failed, withAbortSignal(signal, BACKGROUND_CONTEXT)),
					]);
				}
			}
		};

		self.onLive(async (ctx) => {
			// A stop between the vault and our own record leaves a secret nobody uses.
			const kept = joined.value;
			if (kept !== null) await secrets.keepOnly({ thing: kept.thing, tokens: [kept.token] }, ctx).catch(() => {});
			for (;;) {
				const now = work.value;
				const stop = new AbortController();
				const signal = AbortSignal.any(
					ctx.abortSignal === undefined ? [stop.signal] : [stop.signal, ctx.abortSignal],
				);
				const running = run(now, signal).catch((error: unknown) => {
					if (signal.aborted) return;
					// Approved at the hub, but the secret couldn't be kept here.
					reportError("gangway: connecting to the hub", error, ctx);
					pairing.set("notKept");
				});
				try {
					await until(work, (value) => value !== now, ctx);
				} catch {
					// This object ends.
					return;
				} finally {
					stop.abort();
					await running;
				}
			}
		});

		return {
			stands: self.derive([joined, pairing, link], ([now, asked, status]): ConnectionState => {
				if (now !== null) return { kind: "connected", hub: now.hub, address: now.address, link: status };
				if (asked === null || typeof asked === "string") return { kind: "none", failed: asked ?? "no" };
				const approveAt = new URL(approvalPath(asked.code), asked.hub).href;
				return { kind: "pairing", hub: asked.hub, code: asked.code, approveAt };
			}),
			computers: self.derive([joined, computers], ([now, told]) => {
				if (now === null) return [];
				return told?.host === now.host ? [...told.all] : null;
			}),
			standing: self.derive([standing], ([now]) => now),
			membership: async () => {
				const now = joined.value;
				return now === null ? null : { hub: now.hub, host: now.host, secret: await secretOf(now) };
			},
			connect: async ({ hub: typed, name }, ctx) => {
				if (joined.value !== null) throw cannot("connected already", messages.message("connectedAlready"));
				const hub = hubOrigin(typed);
				if (hub === undefined) throw cannot("no hub address", messages.message("badHub"));
				const called = name.trim();
				if (called === "" || called.length > NAME_MAX) throw cannot("no name", messages.message("badName"));
				const started = await startPairing(hub, called, ctx.abortSignal);
				if (typeof started === "string") throw cannot(started, messages.message(NOT_STARTED[started]));
				pairing.set(started);
				return null;
			},
			cancel: async () => {
				const asked = pairing.value;
				pairing.set(null);
				if (asked !== null && typeof asked !== "string") await giveUp(asked);
				return null;
			},
			disconnect: async () => {
				const now = joined.value;
				if (now === null) return null;
				// Whoever asked may have come through the hub, and is gone with the link: this goes on without them.
				const { thing, token } = now;
				const secret = await secretOf(now).catch(() => undefined);
				await stored.change((draft) => {
					draft.joined = null;
				}, BACKGROUND_CONTEXT);
				await secrets.remove({ thing, token }, BACKGROUND_CONTEXT);
				// A hub that can't be told keeps it listed as offline, and its owner removes it there.
				if (secret !== undefined)
					await askHub(now.hub, { method: "DELETE", path: hostPath(now.host), secret, answers: nothing });
				return null;
			},
		};
	});
	// The connection lives as long as the plugin runs, looked at or not.
	contribute(host, gangwayPlugin.id("keep-connected"), (self) => {
		self.get(Connection, {});
	});
}

const NOT_STARTED = { unreachable: "unreachable", "no-hub": "noHub", "too-many": "tooManyTries" } as const;

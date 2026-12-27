// Tells the hub's open pages that a list they show is another one now, over a stream for each (server-sent events). It
// says only that. The page then asks the list's own route, so what someone may see is decided in one place.

import { Readable } from "node:stream";
import { judge, type Person } from "./access.ts";
import { refusal } from "./answer.ts";
import { ALIVE, CHANGED, CHANGES_PATH } from "./contract.ts";
import type { Feature } from "./feature.ts";
import type { Log } from "./log.ts";
import { hashOf } from "./random.ts";
import { type Route, route } from "./route.ts";

type Parts = {
	readonly features: readonly Feature[];
	readonly standing: (session: string) => Person | undefined;
	readonly log: Log;
};

type Stream = {
	readonly person: Person;
	readonly body: Readable;
	/** What the lists were when it was last told. */
	seen: string;
};

/** All that changes within this time is told as one. */
const TOGETHER_MS = 250;
/** Only pages someone looks at have one, on all of a person's devices. */
const STREAMS_MAX = 20;
/** Whoever reads none of it for this many bytes is let go. */
const UNREAD_MAX = 1024;

export function createChanges({ features, standing, log }: Parts) {
	const lists = features.flatMap(({ routes }) => routes ?? []).filter(({ watched }) => watched);
	const streams = new Set<Stream>();
	let timer: NodeJS.Timeout | undefined;

	/** What the lists answer `person` now: nobody hears that something changed which they may not see. */
	const seenBy = async (person: Person): Promise<string> => {
		const theirs = lists.filter(({ access }) => judge(access, { person, host: undefined }, undefined) === "allow");
		const ask = { person, params: {}, query: new URLSearchParams(), headers: {}, body: undefined };
		const answers = theirs.map(async (list) => (await list.handle(ask as Parameters<Route["handle"]>[0])).body);
		return hashOf((await Promise.all(answers)).join("\n"));
	};

	const say = ({ body }: Stream, word: string): void => {
		if (!body.push(`data: ${word}\n\n`)) body.destroy();
	};

	const tell = async (): Promise<void> => {
		for (const stream of streams) {
			const now = await seenBy(stream.person);
			if (now === stream.seen) continue;
			stream.seen = now;
			say(stream, CHANGED);
		}
	};

	/** Something changed that a list may show. */
	const look = (): void => {
		timer ??= setTimeout(() => {
			timer = undefined;
			tell().catch((error: unknown) => log.failed("telling the pages", error));
		}, TOGETHER_MS);
	};

	const feature: Feature = {
		routes: [
			route({
				method: "GET",
				path: CHANGES_PATH,
				access: "signed-in",
				handle: async ({ person }) => {
					const theirs = [...streams].filter((stream) => stream.person.who.id === person.who.id);
					if (theirs.length >= STREAMS_MAX) return refusal(429, "too_many_attempts");
					const body = new Readable({ highWaterMark: UNREAD_MAX, read: () => {} });
					const stream: Stream = { person, body, seen: "" };
					streams.add(stream);
					body.on("close", () => streams.delete(stream));
					stream.seen = await seenBy(person);
					// The browser hears of the connection with the first bytes.
					say(stream, ALIVE);
					return {
						status: 200,
						headers: [
							// By this cloudflared knows to pass on each word as it comes, and nginx by the last.
							["content-type", "text/event-stream"],
							["cache-control", "no-store"],
							["x-accel-buffering", "no"],
						],
						body,
					};
				},
			}),
		],
		recheck: () => {
			for (const { person, body } of streams) if (standing(person.session) === undefined) body.destroy();
		},
		// Cloudflare ends what is silent for 125 seconds, and a page looks for another when it hears nothing.
		tidy: () => {
			for (const stream of streams) say(stream, ALIVE);
		},
		stop: () => clearTimeout(timer),
	};
	return { feature, look };
}

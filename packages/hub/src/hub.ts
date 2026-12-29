// What the hub is made of. A feature gets what it needs from the others here; the core only sees the list.

import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLOSE } from "@gangway/protocol";
import { createChanges } from "./core/changes.ts";
import { openDatabase } from "./core/database.ts";
import type { Feature } from "./core/feature.ts";
import { homeScreenIn } from "./core/files.ts";
import { createFrontDoor } from "./core/front-door.ts";
import { Labels } from "./core/labels.ts";
import type { Log } from "./core/log.ts";
import type { Settings } from "./core/settings.ts";
import { webApp } from "./core/web-app.ts";
import { createApp } from "./features/app/index.ts";
import { Door } from "./features/door/door.ts";
import { createForwards } from "./features/forwards/index.ts";
import { createGuests } from "./features/guests/index.ts";
import { createHome } from "./features/home/index.ts";
import { createHosts } from "./features/hosts/index.ts";
import { createMachines } from "./features/machines/index.ts";
import { PI_ENV_FOLDER } from "./features/machines/script.ts";
import { createPages } from "./features/pages/index.ts";
import { createRelay } from "./features/relay/index.ts";
import { createSignIn } from "./features/sign-in/index.ts";
import { createVisits, PI_HOME_SCREEN_FOLDER } from "./features/visits/index.ts";
import { signInTeller } from "./features/visits/sign-ins.ts";

export type Hub = {
	/** Ends what is over by time alone. The hub does it by itself, every few seconds. */
	readonly tidy: () => void;
	readonly stop: () => Promise<void>;
};

const PAGES = fileURLToPath(new URL("../dist", import.meta.url));

/** How soon what is over by time alone is noticed. */
const TIDY_MS = 10_000;

/** Starts a hub: it listens when this resolves. */
export async function startHub(settings: Settings, log: Log, webFolder = PAGES): Promise<Hub> {
	const database = openDatabase(settings.dataFolder);
	const { feature: relayFeature, relay } = createRelay({
		log,
		onTurned: (host) => {
			machines.tell(host);
			tellSignIns(host);
			changes.look();
		},
	});
	/** Closes what is open to someone who may no longer have it. */
	const recheck = () => {
		for (const { recheck } of features) recheck?.();
	};
	const { feature: guestsFeature, guests } = createGuests({
		database,
		onReported: (host) => {
			recheck();
			tellSignIns(host);
			changes.look();
		},
	});
	const signIn = createSignIn({
		settings,
		database,
		log,
		isGuest: (email) => guests.isGuest(email),
		onChanged: () => {
			recheck();
			tellSignIns();
		},
	});
	const labels = new Labels(settings, () => parts.flatMap(({ site }) => site ?? []));
	const { feature: hostsFeature, hosts } = createHosts({
		settings,
		database,
		labels,
		onRemoved: (host) => {
			relay.disconnect(host, CLOSE.refused, "Removed at the hub");
			// A Pi also has something open to computers.
			recheck();
		},
		onChanged: () => {
			machines.tell();
			changes.look();
		},
	});
	const tellSignIns = signInTeller({
		hosts,
		relay,
		owner: settings.owner,
		guestsOf: (host) => guests.emailsAt(host),
		since: signIn.since,
	});
	const door = new Door({ settings, signIn, guardedAt: (label) => labels.siteOf(label)?.guarded(label) });
	const visits = createVisits({
		settings,
		hosts,
		relay,
		isGuestAt: (host, who) => guests.isGuestAt(host, who),
		door,
		homeScreen: homeScreenIn(join(webFolder, PI_HOME_SCREEN_FOLDER)),
	});

	const machines = createMachines({
		settings,
		hosts,
		relay,
		programs: join(webFolder, PI_ENV_FOLDER),
	});

	const parts: readonly Feature[] = [
		signIn.feature,
		hostsFeature,
		guestsFeature,
		relayFeature,
		door.feature,
		{ site: visits.site },
		createForwards({ settings, hosts, relay, door }),
		machines.feature,
		createPages({ settings, database, labels, hosts, door, onChanged: () => changes.look() }),
		createHome(visits.openTo),
		createApp(settings),
	];

	const changes = createChanges({ features: parts, standing: signIn.standing, log });

	const features = [...parts, webApp(webFolder, parts), changes.feature];

	database.setUp(features.flatMap(({ tables }) => tables ?? []));
	for (const { start } of features) await start?.();
	const server = createFrontDoor({
		settings,
		features,
		// One that nobody has is answered as a Pi's: a stranger isn't told which there are.
		siteAt: (label) => labels.siteOf(label) ?? visits.site,
		identify: { person: signIn.person, isOver: signIn.isOver, host: (secret) => hosts.bySecret(secret) },
		log,
	});
	const tidy = () => {
		for (const feature of features) {
			try {
				feature.tidy?.(Date.now());
				feature.recheck?.();
			} catch (error) {
				log.failed("tidying up", error);
			}
		}
	};
	// A hub that was killed left its socket behind, and none can listen where a file is.
	if ("path" in settings.listen) rmSync(settings.listen.path, { force: true });
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen({ ...settings.listen }, resolve);
	});
	// Only now: a hub that couldn't start has to end, and a timer would keep it running.
	const tidying = setInterval(tidy, TIDY_MS);
	return {
		tidy,
		stop: async () => {
			clearInterval(tidying);
			for (const { stop } of features) stop?.();
			const closed = new Promise((resolve) => server.close(resolve));
			server.closeAllConnections();
			await closed;
			database.close();
		},
	};
}

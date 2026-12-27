// Published pages: a host's agent sends a folder of files, the hub keeps a copy and answers it at an address of its own,
// also while the host is off. The host that made a page changes it; the owner sees them all, says which are public, and
// deletes them.

import { join } from "node:path";
import type { Readable } from "node:stream";
import {
	object,
	one,
	PAGES_MAX,
	type PageHead,
	type PageInfo,
	type PageList,
	pageBytes,
	pagePath,
	pagesPath,
} from "@gangway/protocol";
import { type Answer, done, json, refusal } from "../../core/answer.ts";
import type { Database } from "../../core/database.ts";
import type { Feature } from "../../core/feature.ts";
import { addressOf } from "../../core/places.ts";
import { route, uploadRoute } from "../../core/route.ts";
import type { Settings } from "../../core/settings.ts";
import type { Door } from "../door/door.ts";
import type { Hosts } from "../hosts/hosts.ts";
import { Bundles } from "./bundles.ts";
import type { Published } from "./contract.ts";
import { PAGE_TABLES, type Page, Pages } from "./pages.ts";
import { FAMILY, idIn, labelOf, PageSite } from "./site.ts";
import { type Refusal, receive } from "./upload.ts";

type Parts = {
	readonly settings: Settings;
	readonly database: Database;
	readonly hosts: Hosts;
	readonly door: Door;
	/** What is published, or for whom, is something else now. */
	readonly onChanged: () => void;
};

/** All pages together: 2 GB. */
const BYTES_MAX = 2 * 1024 ** 3;

const PUBLISHES = { times: 60, perMs: 60_000 };
const Access = object({ public: one(true, false) });

export function createPages({ settings, database, hosts, door, onChanged }: Parts): Feature {
	const pages = new Pages(database);
	const bundles = new Bundles(join(settings.dataFolder, "pages"));
	const site = new PageSite({ settings, pages, bundles, door });
	/** What is being sent now, in bytes for each upload: it has its room already. */
	const arriving = new Set<{ readonly bytes: number }>();

	const changed = () => {
		// What someone is reading may be gone, or private from now on.
		site.recheck();
		onChanged();
	};

	const addressFor = (page: string): string => addressOf(settings, labelOf(page));
	const told = ({ id, title, bytes, publishedAt, ...page }: Page): PageInfo => ({
		page: id,
		title,
		public: page.public,
		address: addressFor(id),
		bytes,
		published_at: publishedAt,
	});
	const ofHost = (id: string, host: string): Page | undefined => {
		const page = pages.byId(id);
		return page?.host === host ? page : undefined;
	};

	const noRoom = (head: PageHead, isNew: boolean): Refusal | undefined => {
		const kept = pages.all();
		if (isNew && kept.length + arriving.size >= PAGES_MAX) return { status: 507, why: "too_many_pages" };
		// A page that is replaced counts twice until it is: both are on the disk.
		const taken = [...kept, ...arriving].reduce((sum, { bytes }) => sum + bytes, 0);
		return taken + pageBytes(head) > BYTES_MAX ? { status: 507, why: "no_room" } : undefined;
	};

	/** Takes an upload in, whole or not at all. `id`: the page it replaces. */
	const publish = async (host: string, id: string | undefined, source: Readable): Promise<Answer> => {
		let mine: { readonly bytes: number } | undefined;
		const judge = (head: PageHead): Refusal | undefined => {
			if (id !== undefined && ofHost(id, host) === undefined) return { status: 404, why: "not_found" };
			const refused = noRoom(head, id === undefined);
			if (refused !== undefined) return refused;
			mine = { bytes: pageBytes(head) };
			arriving.add(mine);
			return undefined;
		};
		try {
			const [bundle, received] = await bundles.make(
				(file) => receive(source, file, judge),
				({ kind }) => kind === "complete",
			);
			if (received.kind === "cut") return refusal(408, "cut");
			if (received.kind === "refused") return refusal(received.status, received.why);
			const upload = { head: received.head, bundle };
			// As it is now: the owner may have deleted it, or removed the host, while this was on its way.
			const before = id === undefined ? undefined : ofHost(id, host)?.bundle;
			const page =
				hosts.byId(host) === undefined
					? undefined
					: id === undefined
						? pages.add(host, upload, Date.now())
						: pages.replace(id, host, upload, Date.now());
			const old = page === undefined ? bundle : before;
			if (old !== undefined) bundles.remove(old);
			changed();
			return page === undefined ? refusal(404, "not_found") : json(told(page), id === undefined ? 201 : 200);
		} finally {
			if (mine !== undefined) arriving.delete(mine);
		}
	};

	const remove = ({ id, bundle }: Page): Answer => {
		pages.remove(id);
		bundles.remove(bundle);
		changed();
		return done;
	};

	/** A private page as the door knows it. It is asked for a public one too: that may have been private a moment ago. */
	const guardedOf = (id: string) =>
		pages.byId(id) && {
			mayOpen: ({ owner }: { readonly owner: boolean }) => owner,
			arriveAt: (to: string) => to,
		};

	return {
		tables: PAGE_TABLES,
		pages: [{ path: "/pages", access: "owner" }],
		site,
		guarded: (label) => (label.startsWith(`${FAMILY}--`) ? guardedOf(idIn(label)) : undefined),
		start: async () => bundles.keepOnly(new Set(pages.all().map(({ bundle }) => bundle))),
		recheck: () => site.recheck(),
		routes: [
			route({
				method: "GET",
				path: pagesPath(":host"),
				access: "pi",
				handle: ({ host }) =>
					json({
						pages: pages
							.all()
							.filter((page) => page.host === host)
							.map(told),
					} satisfies PageList),
			}),
			uploadRoute({
				method: "POST",
				path: pagesPath(":host"),
				access: "pi",
				limit: PUBLISHES,
				handle: ({ host, body }) => publish(host, undefined, body),
			}),
			uploadRoute({
				method: "PUT",
				path: pagePath(":host", ":page"),
				access: "pi",
				limit: PUBLISHES,
				handle: ({ host, params, body }) => publish(host, params.page, body),
			}),
			route({
				method: "DELETE",
				path: pagePath(":host", ":page"),
				access: "pi",
				handle: ({ host, params }) => {
					const page = ofHost(params.page, host);
					return page === undefined ? refusal(404, "not_found") : remove(page);
				},
			}),
			route({
				method: "GET",
				path: "/api/pages",
				access: "owner",
				watched: true,
				handle: () =>
					json(
						pages.all().map(
							(page): Published => ({
								...told(page),
								pi: (page.host === null ? undefined : hosts.byId(page.host)?.name) ?? null,
							}),
						),
					),
			}),
			route({
				method: "POST",
				path: "/api/pages/:page",
				access: "owner",
				body: Access,
				handle: ({ params, body }) => {
					if (!pages.setPublic(params.page, body.public)) return refusal(404, "not_found");
					changed();
					return done;
				},
			}),
			route({
				method: "DELETE",
				path: "/api/pages/:page",
				access: "owner",
				handle: ({ params }) => {
					const page = pages.byId(params.page);
					return page === undefined ? refusal(404, "not_found") : remove(page);
				},
			}),
		],
	};
}

// The published pages: which there are, whose, for whom, and where each of their files is in the page's bundle
// (`bundles.ts`). The row says which bundle counts, so a page changes, and ends, with one write here.

import { randomBytes } from "node:crypto";
import type { PageHead } from "@gangway/protocol";
import type { Database, Tables } from "../../core/database.ts";

export type Page = {
	readonly id: string;
	/** The host that made it, `null` once that was removed. */
	readonly host: string | null;
	readonly title: string;
	readonly public: boolean;
	readonly bundle: string;
	readonly bytes: number;
	readonly publishedAt: number;
};

/** Where a file is in its page's bundle. */
export type PageFile = { readonly path: string; readonly start: number; readonly size: number };

/** What was uploaded: the bundle that is complete, and what is in it. */
export type Upload = { readonly head: PageHead; readonly bundle: string };

export const PAGE_TABLES: Tables = {
	feature: "pages",
	steps: [
		// A page outlives its host: what someone published doesn't vanish because a computer was replaced.
		`CREATE TABLE pages (
			id TEXT PRIMARY KEY,
			host TEXT REFERENCES hosts (id) ON DELETE SET NULL,
			title TEXT NOT NULL,
			public INTEGER NOT NULL,
			bundle TEXT NOT NULL UNIQUE,
			bytes INTEGER NOT NULL,
			published_at INTEGER NOT NULL
		) STRICT;
		CREATE TABLE page_files (
			page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
			path TEXT NOT NULL,
			start INTEGER NOT NULL,
			size INTEGER NOT NULL,
			PRIMARY KEY (page, path)
		) STRICT, WITHOUT ROWID`,
	],
};

type Row = Omit<Page, "public"> & { readonly public: number };

const SELECT = "SELECT id, host, title, public, bundle, bytes, published_at AS publishedAt FROM pages";
const pageOf = (row: Row): Page => ({ ...row, public: row.public === 1 });

export class Pages {
	readonly #database: Database;

	constructor(database: Database) {
		this.#database = database;
	}

	/** The last published first. */
	all(): Page[] {
		return this.#database.all<Row>(`${SELECT} ORDER BY published_at DESC, id`).map(pageOf);
	}

	byId(id: string): Page | undefined {
		const row = this.#database.one<Row>(`${SELECT} WHERE id = ?`, id);
		return row && pageOf(row);
	}

	file(page: string, path: string): PageFile | undefined {
		return this.#database.one<PageFile>(
			"SELECT path, start, size FROM page_files WHERE page = ? AND path = ?",
			page,
			path,
		);
	}

	add(host: string, { head, bundle }: Upload, now: number): Page {
		// 128 bits: the address is all that keeps a public page from who wasn't given it.
		const id = randomBytes(16).toString("hex");
		this.#database.together(() => {
			this.#database.run(
				"INSERT INTO pages VALUES (?, ?, ?, ?, ?, 0, ?)",
				id,
				host,
				head.title,
				Number(head.public ?? false),
				bundle,
				now,
			);
			this.#fill(id, head);
		});
		return this.byId(id) as Page;
	}

	/** Puts `upload` in the place of what `host` had published as `id`. `undefined`: that is gone, or never was its own. */
	replace(id: string, host: string, { head, bundle }: Upload, now: number): Page | undefined {
		let changed = 0;
		this.#database.together(() => {
			changed = this.#database.run(
				"UPDATE pages SET title = ?, public = coalesce(?, public), bundle = ?, published_at = ? WHERE id = ? AND host = ?",
				head.title,
				head.public === undefined ? null : Number(head.public),
				bundle,
				now,
				id,
				host,
			);
			if (changed > 0) this.#fill(id, head);
		});
		return changed > 0 ? this.byId(id) : undefined;
	}

	/** Whether it was there. */
	setPublic(id: string, isPublic: boolean): boolean {
		return this.#database.run("UPDATE pages SET public = ? WHERE id = ?", Number(isPublic), id) > 0;
	}

	remove(id: string): void {
		this.#database.run("DELETE FROM pages WHERE id = ?", id);
	}

	/** Says what the page's new bundle holds, in the order it was sent. */
	#fill(page: string, { files }: PageHead): void {
		this.#database.run("DELETE FROM page_files WHERE page = ?", page);
		let start = 0;
		for (const { path, size } of files) {
			this.#database.run("INSERT INTO page_files VALUES (?, ?, ?, ?)", page, path, start, size);
			start += size;
		}
		this.#database.run("UPDATE pages SET bytes = ? WHERE id = ?", start, page);
	}
}

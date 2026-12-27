// The hub's one SQLite file. Features declare their tables and own them; nobody reads another's.

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

/**
 * One feature's tables: SQL steps, each run once and in order. A step that has shipped never changes; a change is a new
 * step at the end.
 */
export type Tables = { readonly feature: string; readonly steps: readonly string[] };

export class Database {
	/** For Better Auth, which keeps its tables in the same file. */
	readonly raw: DatabaseSync;
	readonly #statements = new Map<string, StatementSync>();

	constructor(raw: DatabaseSync) {
		this.raw = raw;
		// WAL and the wait: the owner's link is made by a second process while the hub runs. In memory: only the data's folder
		// may be writable.
		raw.exec(
			"PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY",
		);
	}

	setUp(all: readonly Tables[]): void {
		this.raw.exec("CREATE TABLE IF NOT EXISTS steps (feature TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT");
		for (const { feature, steps } of all) {
			const done = this.one<{ done: number }>("SELECT done FROM steps WHERE feature = ?", feature)?.done ?? 0;
			this.together(() => {
				for (const step of steps.slice(done)) this.raw.exec(step);
				this.run(
					"INSERT INTO steps VALUES (?, ?) ON CONFLICT (feature) DO UPDATE SET done = excluded.done",
					feature,
					Math.max(done, steps.length),
				);
			});
		}
	}

	/** The rows are the caller's own table, so it says their type. */
	all<Row>(sql: string, ...values: SQLInputValue[]): Row[] {
		return this.#prepared(sql).all(...values) as Row[];
	}

	one<Row>(sql: string, ...values: SQLInputValue[]): Row | undefined {
		return this.#prepared(sql).get(...values) as Row | undefined;
	}

	/** How many rows changed. */
	run(sql: string, ...values: SQLInputValue[]): number {
		return Number(this.#prepared(sql).run(...values).changes);
	}

	/** All of `work`'s writes or none. */
	together(work: () => void): void {
		this.raw.exec("BEGIN IMMEDIATE");
		try {
			work();
			this.raw.exec("COMMIT");
		} catch (error) {
			this.raw.exec("ROLLBACK");
			throw error;
		}
	}

	close(): void {
		this.raw.close();
	}

	#prepared(sql: string): StatementSync {
		const known = this.#statements.get(sql);
		if (known !== undefined) return known;
		const made = this.raw.prepare(sql);
		this.#statements.set(sql, made);
		return made;
	}
}

/** Opens the database in `folder`, which only this user can read. */
export function openDatabase(folder: string): Database {
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const file = join(folder, "hub.sqlite");
	const database = new Database(new DatabaseSync(file));
	chmodSync(file, 0o600);
	return database;
}

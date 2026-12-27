// The hub's one SQLite file. Features declare their tables and own them; nobody reads another's.

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { hashOf } from "./random.ts";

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

	/** Makes `tables`, the features' SQL for them, in a new file. One that has others is refused: nothing is carried over. */
	setUp(tables: readonly string[]): void {
		const sql = tables.join(";");
		// What SQLite keeps for this is a number.
		const version = Number.parseInt(hashOf(sql).slice(0, 7), 16);
		if (this.one<{ user_version: number }>("PRAGMA user_version")?.user_version === version) return;
		try {
			this.together(() => this.raw.exec(`${sql}; PRAGMA user_version = ${version}`));
		} catch (error) {
			const why = error instanceof Error ? error.message : "failed";
			throw new Error(`The hub's data is of another version. Start with an empty data folder (${why})`);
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

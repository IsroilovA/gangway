// Who may enter which host as a guest: the last report of each. Pi has the people and their roles, so nothing else writes
// here, and nothing here says what a guest may do.

import type { GuestReport } from "@gangway/protocol";
import type { Database, Tables } from "../../core/database.ts";

export const GUEST_TABLES: Tables = {
	feature: "guests",
	steps: [
		// They go with their host, in the same write: nobody has to remember it.
		`CREATE TABLE guests (
			host TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
			email TEXT NOT NULL,
			id TEXT NOT NULL,
			PRIMARY KEY (host, email)
		) STRICT;
		CREATE INDEX guests_by_email ON guests (email)`,
		"ALTER TABLE guests DROP COLUMN id",
	],
};

export class Guests {
	readonly #database: Database;

	constructor(database: Database) {
		this.#database = database;
	}

	/** Whether any host names this email. */
	isGuest(email: string): boolean {
		return this.#database.one("SELECT 1 FROM guests WHERE email = ? LIMIT 1", email) !== undefined;
	}

	/** Whether `host` does. */
	isGuestAt(host: string, email: string): boolean {
		return this.#database.one("SELECT 1 FROM guests WHERE host = ? AND email = ?", host, email) !== undefined;
	}

	/** Takes `report` as all there is about `host`. */
	replace(host: string, { guests }: GuestReport): void {
		this.#database.together(() => {
			this.#database.run("DELETE FROM guests WHERE host = ?", host);
			for (const email of guests) this.#database.run("INSERT OR IGNORE INTO guests VALUES (?, ?)", host, email);
		});
	}
}

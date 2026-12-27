// Who may enter which host as a guest: the last report of each. Pi has the people and their roles, so nothing else writes
// here, and nothing here says what a guest may do.

import type { GuestReport, Who } from "@gangway/protocol";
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
		// Those of a Pi that is offline now stay in.
		`ALTER TABLE guests RENAME TO by_email;
		CREATE TABLE guests (
			host TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
			known_by TEXT NOT NULL,
			id TEXT NOT NULL,
			PRIMARY KEY (host, known_by, id)
		) STRICT;
		INSERT INTO guests SELECT host, 'email', email FROM by_email;
		DROP TABLE by_email;
		CREATE INDEX guests_by_id ON guests (id)`,
	],
};

export class Guests {
	readonly #database: Database;

	constructor(database: Database) {
		this.#database = database;
	}

	/** Whether any host names this email. */
	isGuest(email: string): boolean {
		return (
			this.#database.one("SELECT 1 FROM guests WHERE known_by = 'email' AND id = ? LIMIT 1", email) !== undefined
		);
	}

	/** Whether `host` names them. */
	isGuestAt(host: string, { by, id }: Who): boolean {
		const sql = "SELECT 1 FROM guests WHERE host = ? AND known_by = ? AND id = ?";
		return this.#database.one(sql, host, by, id) !== undefined;
	}

	/** Takes `report` as all there is about `host`. */
	replace(host: string, { guests }: GuestReport): void {
		this.#database.together(() => {
			this.#database.run("DELETE FROM guests WHERE host = ?", host);
			for (const { by, id } of guests)
				this.#database.run("INSERT OR IGNORE INTO guests VALUES (?, ?, ?)", host, by, id);
		});
	}
}

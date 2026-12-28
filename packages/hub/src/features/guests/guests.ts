// Who may enter which host as a guest: the last report of each. Pi has the people and their roles, so nothing else writes
// here, and nothing here says what a guest may do.

import type { GuestReport, Who } from "@gangway/protocol";
import type { Database } from "../../core/database.ts";

/** They go with their host, in the same write: nobody has to remember it. */
export const GUEST_TABLES = `
	CREATE TABLE guests (
		host TEXT NOT NULL REFERENCES hosts (id) ON DELETE CASCADE,
		known_by TEXT NOT NULL,
		id TEXT NOT NULL,
		PRIMARY KEY (host, known_by, id)
	) STRICT;
	CREATE INDEX guests_by_id ON guests (id)`;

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

	/** The emails `host` names. */
	emailsAt(host: string): string[] {
		return this.#database
			.all<{ id: string }>("SELECT id FROM guests WHERE host = ? AND known_by = 'email'", host)
			.map(({ id }) => id);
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

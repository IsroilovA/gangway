// The accounts and sign-ins Better Auth keeps, asked and ended directly. Its own API answers only for a request with a
// cookie, but an open page's right to stay is asked about by the sign-in's id, often, and without waiting.
//
// Nothing else reads these tables. The version of Better Auth is pinned, and `sign-in.test.ts` checks what is read here.

import type { Database } from "../../core/database.ts";
import { NOTED_SECONDS, SESSION_SECONDS } from "./auth.ts";

const STRANGER_MS = 3600_000;

export class Accounts {
	readonly #database: Database;

	constructor(database: Database) {
		this.#database = database;
	}

	/** The email signed in as `session`, while that lasts. */
	emailOf(session: string, now: number): string | undefined {
		const row = this.#database.one<{ email: string; expiresAt: string }>(
			'SELECT email, expiresAt FROM session JOIN "user" ON "user".id = userId WHERE session.id = ?',
			session,
		);
		return row !== undefined && Date.parse(row.expiresAt) > now ? row.email : undefined;
	}

	/** When the oldest sign-in of `email` that still stands began. */
	since(email: string, now: number): number | undefined {
		const row = this.#database.one<{ since: string | null }>(
			'SELECT min(session.createdAt) AS since FROM session JOIN "user" ON "user".id = userId WHERE email = ? AND expiresAt > ?',
			email,
			new Date(now).toISOString(),
		);
		return typeof row?.since === "string" ? Date.parse(row.since) : undefined;
	}

	/** A browser used `session` at a Pi's address: it lasts from now on, as if used at the hub. Written once a day. */
	keep(session: string, now: number): void {
		const until = (seconds: number) => new Date(now + seconds * 1000).toISOString();
		this.#database.run(
			"UPDATE session SET expiresAt = ? WHERE id = ? AND expiresAt < ?",
			until(SESSION_SECONDS),
			session,
			until(SESSION_SECONDS - NOTED_SECONDS),
		);
	}

	/**
	 * Drops sign-ins that are over, or were begun and left. Better Auth does so only when someone comes back from a provider.
	 * Answers whether one ran out.
	 */
	forget(now: number): boolean {
		const [ranOut = 0] = ["session", "verification"].map((table) =>
			this.#database.run(`DELETE FROM ${table} WHERE expiresAt < ?`, new Date(now).toISOString()),
		);
		return ranOut > 0;
	}

	end(session: string): void {
		this.#database.run("DELETE FROM session WHERE id = ?", session);
	}

	/** Ends every sign-in of whoever is signed in as `session`. */
	endAll(session: string): void {
		this.#database.run("DELETE FROM session WHERE userId = (SELECT userId FROM session WHERE id = ?)", session);
	}

	/**
	 * Removes whoever may open nothing, with their accounts and sign-ins, which the tables tie to them. Not in their first
	 * hour: they may be about to use a link.
	 */
	forgetStrangers(now: number, mayOpenAny: (email: string) => boolean): void {
		const old = this.#database.all<{ id: string; email: string }>(
			'SELECT id, email FROM "user" WHERE createdAt < ?',
			new Date(now - STRANGER_MS).toISOString(),
		);
		for (const { id, email } of old)
			if (!mayOpenAny(email)) this.#database.run('DELETE FROM "user" WHERE id = ?', id);
	}
}

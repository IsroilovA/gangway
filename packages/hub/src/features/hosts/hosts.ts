// The connected hosts, Pis and machines: which there are, their names and labels, and the hash of each one's secret. The one owner of
// these; whether one is online is the relay's to know.

import { randomUUID } from "node:crypto";
import type { HostKind } from "../../core/access.ts";
import type { Database } from "../../core/database.ts";
import { hashOf } from "../../core/random.ts";
import { labelFor } from "./labels.ts";

export type Host = {
	readonly id: string;
	readonly kind: HostKind;
	readonly name: string;
	/** The first part of its address. */
	readonly label: string;
};

/** `id`: a new one, unless the host has its own. */
type NewHost = Pick<Host, "kind" | "name"> & { readonly id?: string; readonly secretHash: string };

export type HostsTold = {
	/** One was added, renamed or removed. */
	readonly onChanged: () => void;
	/** One is gone: what is open to it has to close. */
	readonly onRemoved: (host: string) => void;
};

export const HOST_TABLES = `
	CREATE TABLE hosts (
		id TEXT PRIMARY KEY,
		kind TEXT NOT NULL,
		name TEXT NOT NULL,
		label TEXT NOT NULL UNIQUE,
		secret_hash TEXT NOT NULL UNIQUE,
		added_at INTEGER NOT NULL
	) STRICT`;

const COLUMNS = "id, kind, name, label";

export class Hosts {
	readonly #database: Database;
	readonly #reserved: ReadonlySet<string>;
	readonly #told: HostsTold;

	/** `reserved`: labels that are taken by something else, such as the hub's own. */
	constructor(database: Database, reserved: readonly string[], told: HostsTold) {
		this.#database = database;
		this.#reserved = new Set(reserved);
		this.#told = told;
	}

	/** By name. */
	all(): Host[] {
		return this.#database.all<Host>(`SELECT ${COLUMNS} FROM hosts ORDER BY name COLLATE NOCASE, added_at`);
	}

	ofKind(kind: HostKind): Host[] {
		return this.all().filter((host) => host.kind === kind);
	}

	byId(id: string): Host | undefined {
		return this.#database.one<Host>(`SELECT ${COLUMNS} FROM hosts WHERE id = ?`, id);
	}

	byLabel(label: string): Host | undefined {
		return this.#database.one<Host>(`SELECT ${COLUMNS} FROM hosts WHERE label = ?`, label);
	}

	bySecret(secret: string): Host | undefined {
		return this.#database.one<Host>(`SELECT ${COLUMNS} FROM hosts WHERE secret_hash = ?`, hashOf(secret));
	}

	/** The label a host of this name gets now. */
	labelFor(name: string): string {
		return labelFor(name, new Set([...this.#reserved, ...this.all().map(({ label }) => label)]));
	}

	add({ id = randomUUID(), kind, name, secretHash }: NewHost, now: number): Host {
		const host: Host = { id, kind, name, label: this.labelFor(name) };
		this.#database.run(
			"INSERT INTO hosts (id, kind, name, label, secret_hash, added_at) VALUES (?, ?, ?, ?, ?, ?)",
			...[id, kind, name, host.label, secretHash, now],
		);
		this.#told.onChanged();
		return host;
	}

	/** From now on the host is known by another secret, and no longer by the one before. */
	renew(id: string, secretHash: string): void {
		this.#database.run("UPDATE hosts SET secret_hash = ? WHERE id = ?", secretHash, id);
	}

	/** Its address stays: people have it in their bookmarks, and Pi in its settings. Whether it was there. */
	rename(id: string, name: string): boolean {
		const renamed = this.#database.run("UPDATE hosts SET name = ? WHERE id = ?", name, id) > 0;
		if (renamed) this.#told.onChanged();
		return renamed;
	}

	/** Whether it was there. What is open to it closes. */
	remove(id: string): boolean {
		const removed = this.#database.run("DELETE FROM hosts WHERE id = ?", id) > 0;
		if (removed) {
			this.#told.onChanged();
			this.#told.onRemoved(id);
		}
		return removed;
	}
}

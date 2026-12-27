// The bytes of the published pages: one file on disk for all files of a page, a bundle, as they were sent. A name that
// came from outside is so never a path here, and a page is there or gone by one file.
//
// A bundle is complete and on the disk before the database names it, and is deleted after the database forgot it. A
// crash in between leaves one that nothing names, which the next start removes.

import { randomUUID } from "node:crypto";
import { mkdirSync, openSync, readdirSync, rmSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";

export class Bundles {
	readonly #folder: string;

	constructor(folder: string) {
		this.#folder = folder;
	}

	/** Makes the folder, and removes all bundles but those `named`. */
	keepOnly(named: ReadonlySet<string>): void {
		mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
		for (const name of readdirSync(this.#folder)) if (!named.has(name)) this.remove(name);
	}

	/** A new bundle, which `write` fills. It is removed again unless `write` answers that it is complete. */
	async make<T>(write: (file: FileHandle) => Promise<T>, isComplete: (made: T) => boolean): Promise<[string, T]> {
		const name = randomUUID();
		const file = await open(join(this.#folder, name), "wx", 0o600);
		let complete = false;
		try {
			const made = await write(file);
			if (isComplete(made)) {
				await file.sync();
				complete = true;
			}
			return [name, made];
		} finally {
			await file.close();
			if (!complete) this.remove(name);
		}
	}

	/** Opens a bundle to be read. At once, so that it can't go between being looked up and being opened. */
	open(name: string): number {
		return openSync(join(this.#folder, name), "r");
	}

	/** Whoever is reading it reads on. */
	remove(name: string): void {
		rmSync(join(this.#folder, name), { force: true });
	}
}

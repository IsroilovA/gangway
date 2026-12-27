// What to publish, as it lies on a machine: a folder with its files, or one HTML file, which is a folder of one.
// Nothing is left out in silence but what is reported, and nothing is followed out of the folder.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { isPagePath, PAGE_FILE_MAX, PAGE_FILES_MAX, PAGE_MAX } from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";

/** A file of a page: its name there, and where it is on the machine. */
export type FolderFile = { readonly path: string; readonly size: number; readonly at: string };
export type Folder = { readonly files: readonly FolderFile[]; readonly leftOut: readonly string[] };

type Files = Pick<ExecutionEnv, "canonicalPath" | "fileInfo" | "listDir" | "openBinaryReader">;

/** The bytes read from a machine at a time. */
const PIECE = 1024 * 1024;
const MB = 1024 * 1024;

type Answered<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error };
const must = <T>(answer: Answered<T>): T => {
	if (answer.ok) return answer.value;
	throw cannot(answer.error.message);
};

/** Lists what `path` holds. Refuses what the hub wouldn't take, and says why in words for an agent. */
export async function readFolder(env: Files, path: string, context: Context): Promise<Folder> {
	const root = must(await env.fileInfo(must(await env.canonicalPath(path, context)), context));
	if (root.kind !== "directory") {
		if (!/\.html?$/i.test(root.name)) throw cannot(`${path} is neither a folder nor an HTML file`);
		return checked({ files: [{ path: "index.html", size: root.size, at: root.path }], leftOut: [] });
	}
	const files: FolderFile[] = [];
	const leftOut: string[] = [];
	const folders = [{ at: root.path, below: "" }];
	for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
		for (const entry of must(await env.listDir(folder.at, context))) {
			const name = (folder.below + entry.name).normalize("NFC");
			if (entry.name.startsWith(".")) leftOut.push(name);
			else if (entry.kind === "symlink")
				throw cannot(`${name} is a link. Put the file itself there: links aren't published`);
			else if (!isPagePath(name)) throw cannot(`${JSON.stringify(name)} can't be a page's file: rename it`);
			else if (entry.kind === "directory") folders.push({ at: entry.path, below: `${name}/` });
			else files.push({ path: name, size: entry.size, at: entry.path });
			// Also before the whole of a large folder is read, such as one with its dependencies.
			if (files.length + folders.length + leftOut.length > PAGE_FILES_MAX)
				throw cannot(`${path} has more than ${PAGE_FILES_MAX} files. Publish a folder with only the page's own`);
		}
	}
	return checked({ files, leftOut });
}

function checked(folder: Folder): Folder {
	const { files } = folder;
	if (!files.some(({ path }) => path === "index.html"))
		throw cannot("there is no index.html at the top of the folder: a page begins there");
	const large = files.find(({ size }) => size > PAGE_FILE_MAX);
	if (large !== undefined) throw cannot(`${large.path} is larger than ${PAGE_FILE_MAX / MB} MB`);
	if (files.reduce((sum, { size }) => sum + size, 0) > PAGE_MAX)
		throw cannot(`the files are larger than ${PAGE_MAX / MB} MB together`);
	return folder;
}

/** The bytes of `files`, one after the other, each exactly as long as it was listed. */
export async function* bytesOf(env: Files, files: readonly FolderFile[], context: Context): AsyncGenerator<Uint8Array> {
	for (const { path, size, at } of files) {
		const reader = must(await env.openBinaryReader(at, { noFollow: true }, context));
		try {
			const changed = () => cannot(`${path} changed while it was read. Publish again once it is finished`);
			if (must(await reader.info(context)).size !== size) throw changed();
			for (let offset = 0; offset < size; ) {
				const piece = must(await reader.read(offset, Math.min(PIECE, size - offset), context));
				if (piece.byteLength === 0) throw changed();
				offset += piece.byteLength;
				yield piece;
			}
		} finally {
			await reader.close(context);
		}
	}
}

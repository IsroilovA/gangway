// How a page's address is answered: the rules alone. `site.ts` asks them.

import { isPagePath } from "@gangway/protocol";

export type Found<F> =
	| { readonly kind: "file"; readonly file: F }
	/** A folder was asked for without its last slash: links in its page would lead beside it. */
	| { readonly kind: "folder"; readonly path: string }
	| undefined;

/** The file that `pathname`, as a browser asks it, leads to. `fileAt`: the page's file of this name, if there is one. */
export function findFile<F>(pathname: string, fileAt: (path: string) => F | undefined): Found<F> {
	let asked: string;
	try {
		asked = decodeURIComponent(pathname.slice(1)).normalize("NFC");
	} catch {
		return undefined;
	}
	const at = (path: string) => (isPagePath(path) ? fileAt(path) : undefined);
	const file = at(asked === "" || asked.endsWith("/") ? `${asked}index.html` : asked);
	if (file !== undefined) return { kind: "file", file };
	return at(`${asked}/index.html`) === undefined ? undefined : { kind: "folder", path: `${pathname}/` };
}

export type Part = { readonly start: number; readonly length: number };

/**
 * The part of a file of `size` bytes that a `Range` header asks for: videos play and long downloads go on by it. All of
 * it for a header of another kind, which a server may ignore. `undefined`: there is no such part.
 */
export function partOf(header: string | undefined, size: number): (Part & { readonly whole: boolean }) | undefined {
	const [, from = "", to = ""] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header ?? "") ?? [];
	if (from === "" && to === "") return { start: 0, length: size, whole: true };
	const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
	const end = from === "" || to === "" ? size : Math.min(size, Number(to) + 1);
	return start < end ? { start, length: end - start, whole: false } : undefined;
}

/** By the end of a file's name. Browsers are told to guess nothing, so any other is a plain download. */
const TYPES = new Map(
	Object.entries({
		avif: "image/avif",
		css: "text/css; charset=utf-8",
		csv: "text/csv; charset=utf-8",
		gif: "image/gif",
		htm: "text/html; charset=utf-8",
		html: "text/html; charset=utf-8",
		ico: "image/x-icon",
		jpeg: "image/jpeg",
		jpg: "image/jpeg",
		js: "text/javascript; charset=utf-8",
		json: "application/json",
		m4a: "audio/mp4",
		md: "text/plain; charset=utf-8",
		mjs: "text/javascript; charset=utf-8",
		mov: "video/quicktime",
		mp3: "audio/mpeg",
		mp4: "video/mp4",
		ogg: "audio/ogg",
		otf: "font/otf",
		pdf: "application/pdf",
		png: "image/png",
		svg: "image/svg+xml",
		ttf: "font/ttf",
		txt: "text/plain; charset=utf-8",
		wasm: "application/wasm",
		wav: "audio/wav",
		webm: "video/webm",
		webp: "image/webp",
		woff: "font/woff",
		woff2: "font/woff2",
		xml: "application/xml",
	}),
);

export const typeOf = (path: string): string =>
	TYPES.get(/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "") ?? "application/octet-stream";

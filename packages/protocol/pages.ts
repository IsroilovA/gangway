// Publishing a page: a folder of files that the hub keeps a copy of and answers at an address of the page's own. A host
// lists, changes and deletes only the pages it made itself.
//
// An upload is one request: a line of JSON that names all files with their sizes, then their bytes, one after the other
// in that order. So the hub knows before the first byte whether it takes them, no form of it could hold a link or a
// file twice, and a path is only ever a name in a list: nothing is written to where it says.

import { Label } from "./addresses.ts";
import { type Checked, either, list, object, one, optional, text, whole } from "./check.ts";
import { hostPath } from "./pairing.ts";

const MB = 1024 * 1024;

/** The most one file has. */
export const PAGE_FILE_MAX = 50 * MB;
/** The most all files of a page have together. Cloudflare's free plan takes no request above 100 MB. */
export const PAGE_MAX = 90 * MB;
export const PAGE_FILES_MAX = 1000;
/** Holds the longest list of files: their names have at most three bytes for each character. */
export const PAGE_HEAD_MAX = 1 * MB;
/** The most pages a hub keeps, of all hosts. */
export const PAGES_MAX = 200;
export const TITLE_MAX = 100;

/** `POST`: publishes a new page. `GET`: this host's pages. With the host's secret as bearer. */
export const pagesPath = <H extends string>(host: H) => `${hostPath(host)}/pages` as const;

/** `PUT`: replaces a page of this host. `DELETE`: deletes it. */
export const pagePath = <H extends string, P extends string>(host: H, page: P) => `${pagesPath(host)}/${page}` as const;

/** An address that can't be guessed. Longer than any name, so it is never anything else's. */
export const RandomLabel = text({ max: 32, pattern: /^[0-9a-f]{32}$/ });

/** The label of the page's address. */
export const PageId = either(Label, RandomLabel);

/**
 * Where a file is in its folder, as links name it: parts with `/` between them. None starts with a dot: that keeps out
 * `..` and what people don't mean to publish, such as `.git` and `.env`. No backslash and nothing invisible: browsers
 * would ask for something else. Composed letters, since computers write the same name in two ways.
 */
export const isPagePath = (value: unknown): value is string =>
	typeof value === "string" &&
	value.length <= 300 &&
	/^[^./\\\p{C}][^/\\\p{C}]*(\/[^./\\\p{C}][^/\\\p{C}]*)*$/u.test(value) &&
	value.normalize("NFC") === value;

export const PageHead = object({
	/** One line, for the owner's list. */
	title: text({ min: 1, max: TITLE_MAX, pattern: /^[^\p{C}]*[^\p{C}\s][^\p{C}]*$/u }),
	/** Whether anyone with the link may read it. Left out: as it was, and a new one is private. */
	public: optional(one(true, false)),
	/** The label its address gets. Left out: as it was, and a new one's is random. */
	name: optional(Label),
	files: list(object({ path: isPagePath, size: whole({ min: 0, max: PAGE_FILE_MAX }) }), { max: PAGE_FILES_MAX }),
});
export type PageHead = Checked<typeof PageHead>;

export const pageBytes = ({ files }: Pick<PageHead, "files">): number => files.reduce((sum, { size }) => sum + size, 0);

/** Whether these files make a page: one to begin with, each once, and not too much together. */
export const isWholePage = (head: Pick<PageHead, "files">): boolean => {
	const paths = new Set(head.files.map(({ path }) => path));
	return paths.has("index.html") && paths.size === head.files.length && pageBytes(head) <= PAGE_MAX;
};

/** A page as its host is told. */
export const PageInfo = object({
	page: PageId,
	title: text({ max: TITLE_MAX }),
	public: one(true, false),
	/** An origin. */
	address: text({ min: 1, max: 400 }),
	bytes: whole({ min: 0, max: PAGE_MAX }),
	/** When it was last published, in milliseconds. */
	published_at: whole({ min: 0, max: Number.MAX_SAFE_INTEGER }),
});
export type PageInfo = Checked<typeof PageInfo>;

export const PageList = object({ pages: list(PageInfo, { max: PAGES_MAX }) });
export type PageList = Checked<typeof PageList>;

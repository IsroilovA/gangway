// Taking an upload in: its head, then the bytes of its files into a bundle, as they come. It never holds more than the
// head and one piece in memory.

import type { FileHandle } from "node:fs/promises";
import type { Readable } from "node:stream";
import { isWholePage, PAGE_HEAD_MAX, PAGE_MAX, PageHead, pageBytes, parsed } from "@gangway/protocol";

/** A host that sends nothing for this long isn't waited for. */
const SILENT_MS = 30_000;

export type Received =
	| { readonly kind: "complete"; readonly head: PageHead }
	| { readonly kind: "refused"; readonly status: number; readonly why: string }
	/** The host is gone, or fell silent. */
	| { readonly kind: "cut" };

/** Why an upload isn't taken, once its head is known. */
export type Refusal = Omit<Extract<Received, { kind: "refused" }>, "kind">;

const BAD: Refusal = { status: 400, why: "bad_request" };

/** `judge`: whether the hub takes an upload with this head, asked before any of its files is written. */
export async function receive(
	source: Readable,
	file: FileHandle,
	judge: (head: PageHead) => Refusal | undefined,
	silentMs = SILENT_MS,
): Promise<Received> {
	let head: PageHead | undefined;
	let refused: Refusal | undefined;
	let start = Buffer.alloc(0);
	let written = 0;
	let sent = 0;
	const timer = setTimeout(() => source.destroy(), silentMs);
	const pieces = source.iterator({ destroyOnReturn: false });
	try {
		for (;;) {
			const next = await pieces.next().catch(() => undefined);
			timer.refresh();
			if (next === undefined) return { kind: "cut" };
			if (next.done) break;
			let piece: Buffer = next.value;
			sent += piece.byteLength;
			// Who sends far too much is hung up on.
			if (sent > PAGE_HEAD_MAX + PAGE_MAX) {
				refused = BAD;
				break;
			}
			// The rest of a refused upload is read all the same: a sender hears an answer only once it is done sending.
			if (refused !== undefined) continue;
			if (head === undefined) {
				start = Buffer.concat([start, piece]);
				const end = start.indexOf("\n");
				if (end > PAGE_HEAD_MAX || (end === -1 && start.byteLength > PAGE_HEAD_MAX)) refused = BAD;
				if (refused !== undefined || end === -1) continue;
				head = parsed(start.toString("utf8", 0, end), PageHead);
				refused = head === undefined || !isWholePage(head) ? BAD : judge(head);
				piece = start.subarray(end + 1);
				start = Buffer.alloc(0);
				if (refused !== undefined || head === undefined) continue;
			}
			written += piece.byteLength;
			if (written > pageBytes(head)) refused = BAD;
			else await file.writeFile(piece);
		}
	} finally {
		clearTimeout(timer);
	}
	if (refused === undefined && (head === undefined || written !== pageBytes(head))) refused = BAD;
	return refused !== undefined || head === undefined
		? { kind: "refused", ...(refused ?? BAD) }
		: { kind: "complete", head };
}

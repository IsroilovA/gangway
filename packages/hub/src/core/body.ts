import type { IncomingMessage } from "node:http";

/** Enough for the longest list of guests (`GUESTS_MAX`). */
const BODY_MAX = 64 * 1024;
const BODY_MS = 10_000;

/** A small body as text, or the status to refuse it with. */
export function readBody(request: IncomingMessage): Promise<string | 408 | 413> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = [];
		let size = 0;
		const timer = setTimeout(() => resolve(408), BODY_MS);
		const settle = (value: string | 413) => {
			clearTimeout(timer);
			resolve(value);
		};
		request.on("data", (chunk: Buffer) => {
			size += chunk.byteLength;
			if (size > BODY_MAX) {
				request.pause();
				settle(413);
			} else chunks.push(chunk);
		});
		request.on("end", () => settle(Buffer.concat(chunks).toString("utf8")));
		// Gone: nobody reads the answer.
		request.on("close", () => settle(""));
	});
}

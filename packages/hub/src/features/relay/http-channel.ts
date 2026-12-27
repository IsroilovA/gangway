// One browser request carried to a host and its answer back. Neither side is read faster than the other takes it.

import type { IncomingMessage, ServerResponse } from "node:http";
import { CLOSE, Inflow, Outflow, PART_BYTES } from "@gangway/protocol";
import { answerHeaders } from "./headers.ts";
import type { Holder, Link, Opening } from "./link.ts";

/** Why a request got no answer of its host's. */
export type Unanswered = "busy" | "failed" | "silent";

/** How long a host may take to take more of a request, or to answer it. Long: it may be putting a file somewhere. */
const ANSWER_MS = 120_000;

/** `fail` answers the browser in the host's place: only while nothing of the host's answer went out. */
export function carryRequest(
	link: Link,
	{ opening, holder }: { readonly opening: Opening; readonly holder: Holder },
	{ request, response }: { readonly request: IncomingMessage; readonly response: ServerResponse },
	fail: (why: Unanswered) => void,
): void {
	const whose = opening.forward === undefined ? "pi" : "program";
	let timer: NodeJS.Timeout | undefined;
	let over = false;
	/** Ends both sides, once. `why`: the browser is told, or cut off where it already has a part. */
	const end = (why?: Unanswered) => {
		if (over) return;
		over = true;
		clearTimeout(timer);
		channel?.close(CLOSE.failed);
		if (response.headersSent) response.destroy();
		else if (why !== undefined) fail(why);
	};

	let held = false;
	/** Whenever it is the host's turn, it has this long. Not while a slow browser is still sending. */
	const hostsTurn = (isIt: boolean) => {
		clearTimeout(timer);
		if (isIt && !over && !response.headersSent) timer = setTimeout(end, ANSWER_MS, "silent");
	};

	/** Node throws on what can't be written: a header it refuses, or more bytes than the answer said it has. */
	const write = (act: () => void) => {
		if (over) return;
		try {
			act();
		} catch {
			end("failed");
		}
	};

	const channel = link.openHttp(opening, holder, {
		response: ({ status, headers }) =>
			write(() => {
				const kept = response.headersSent ? undefined : answerHeaders(headers, whose);
				if (kept === undefined) return end("failed");
				clearTimeout(timer);
				// An answer longer or shorter than it says would run into the next one on the same connection.
				response.strictContentLength = true;
				response.writeHead(status, kept.flat());
				response.flushHeaders();
			}),
		data: (payload) =>
			write(() => {
				if (!response.headersSent || !answer.came(payload.byteLength)) return end("failed");
				response.write(payload, () => {
					const credit = answer.took(payload.byteLength);
					if (credit > 0 && !over) channel?.credit(credit);
				});
			}),
		end: () =>
			write(() => {
				if (!response.headersSent) return end("failed");
				response.end();
				over = true;
				// The host may answer before it took it all. The rest is read and dropped, or the browser waits.
				request.resume();
			}),
		credit: (bytes) => {
			if (over) return;
			body.credit(bytes);
			if (held) hostsTurn(true);
		},
		closed: () => end("failed"),
	});
	if (channel === undefined) return fail("busy");
	const answer = new Inflow(channel.window);
	const body = new Outflow(
		{
			send: (part) => channel.send(part),
			end: () => {
				channel.end();
				hostsTurn(true);
			},
			hold: (isHeld) => {
				held = isHeld;
				if (held) request.pause();
				else request.resume();
				hostsTurn(held);
			},
		},
		{ window: channel.window, partBytes: PART_BYTES },
	);

	request.on("data", (chunk: Buffer) => {
		if (!over) body.push(chunk);
	});
	request.on("end", () => {
		if (!over) body.finish();
	});
	// The browser has it all, or left. Until then the request counts as open: what nobody reads waits in this hub.
	response.on("close", () => {
		end();
		channel.finished();
	});
}

// One HTTP request of a browser, asked at a local address: this Pi's, or a dev server's. `node:http` and not `fetch`: it passes bodies as they
// are, streams both ways and says when a part was taken.

import { type IncomingMessage, request } from "node:http";
import { CLOSE, HOP_BY_HOP, headerPairs, Inflow, Outflow, PART_BYTES, WINDOW_BYTES } from "../../protocol/index.ts";
import { BOTH, type Carried, type Channel, type ChannelLink } from "./channel.ts";
import { plainAnswer, programAnswer } from "./forward.ts";

/** Methods that have no body unless they say how long it is. */
const BODILESS = new Set(["GET", "HEAD", "OPTIONS", "DELETE"]);

export function httpChannel({ open, headers, host, port }: Carried, link: ChannelLink): Channel {
	const { method, path } = open.request;
	const window = open.window ?? WINDOW_BYTES;
	const length = open.request.headers.find(([name]) => name.toLowerCase() === "content-length")?.[1];
	const mayHaveBody = length !== undefined || !BODILESS.has(method);
	let over = false;
	let answer: IncomingMessage | undefined;

	/** Ends it here. `code`: the hub is told. */
	const end = (code?: number) => {
		if (over) return;
		over = true;
		asked.destroy();
		if (code !== undefined) link.say({ type: "connection_close", code });
		link.finished();
	};

	const body = new Outflow(
		{
			send: link.data,
			end: () => {
				link.end();
				over = true;
				// Pi may answer before it took all of the request. Then it is done with it.
				if (!asked.writableFinished) asked.destroy();
				link.finished();
			},
			hold: (held) => void (held ? answer?.pause() : answer?.resume()),
		},
		{ window, partBytes: PART_BYTES },
	);

	const framing: readonly (readonly [string, string])[] = !mayHaveBody
		? []
		: [length === undefined ? ["transfer-encoding", "chunked"] : ["content-length", length]];
	const asked = request({
		host,
		port,
		method,
		path,
		headers: [...headers, ...framing].flat(),
		setHost: false,
		...BOTH,
	});
	asked.on("response", (response) => {
		answer = response;
		const answered = headerPairs(response.rawHeaders).filter(([name]) => !HOP_BY_HOP.includes(name.toLowerCase()));
		const said = link.say({
			type: "response",
			status: response.statusCode ?? 0,
			headers: open.forward === undefined ? answered : programAnswer(answered, open.public_origin, port),
		});
		if (!said) return end(CLOSE.failed);
		response.on("data", (chunk: Buffer) => body.push(chunk));
		response.on("end", () => body.finish());
		response.on("error", () => end(CLOSE.failed));
	});
	asked.on("error", () => {
		if (over || answer !== undefined || open.forward === undefined) return end(CLOSE.failed);
		// The hub's own words are about a Pi. This one is here, and its program isn't.
		over = true;
		plainAnswer(link, 502, `Nothing is listening on port ${port} of this computer.`);
	});

	const taken = new Inflow(window);
	return {
		data: (payload) => {
			if (over) return;
			// A body without its framing would reach Pi as a request of its own.
			if (!mayHaveBody || !taken.came(payload.byteLength)) return end(CLOSE.refused);
			asked.write(payload, () => {
				const bytes = taken.took(payload.byteLength);
				if (bytes > 0 && !over) link.say({ type: "credit", bytes });
			});
		},
		end: () => void asked.end(),
		credit: (bytes) => {
			if (!over) body.credit(bytes);
		},
		close: () => end(),
	};
}

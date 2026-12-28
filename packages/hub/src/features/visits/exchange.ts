// When a request is over with all that belongs to it. The answer's end isn't that: a Pi may answer before it has all of a
// request, and the rest is still read then.

import type { ServerResponse } from "node:http";

/** Calls `over` once: `response` went out and its request was read to its end, or their connection is gone. */
export function onceOver(response: ServerResponse, over: () => void): void {
	const { req: request } = response;
	const all = [request, response, request.socket];
	const look = () => {
		// Node tells a request that was answered nothing more of its connection.
		if (!request.socket.destroyed && !(request.closed && response.closed)) return;
		for (const each of all) each.off("close", look);
		over();
	};
	for (const each of all) each.on("close", look);
}

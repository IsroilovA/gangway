// The bytes of one session with a machine's pi-env: a WebSocket to the hub, which joins it to the machine's own. It
// carries what `pi-env serve` has on its input and output, and what was started in it ends with it.

import { type Transport, type TransportEvents, WebSocket } from "@earendil-works/pi-roam/v1/server";
import { CHANNEL_MESSAGE_MAX, CLOSE, MACHINE_PROTOCOL, machinePath } from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import type { Membership } from "../connection/link.ts";
import { messages } from "../messages.ts";

const OPEN_MS = 20_000;

/** Resolves once the machine's side is there too. Rejects, in words for people, when it can't be reached. */
export function openChannel(
	{ hub, host, secret }: Membership,
	machine: string,
	token: string,
	events: TransportEvents,
	signal?: AbortSignal,
): Promise<Transport> {
	const url = new URL(machinePath(host, machine), hub);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	const socket = new WebSocket(url, MACHINE_PROTOCOL, {
		headers: { authorization: `Bearer ${secret}` },
		handshakeTimeout: OPEN_MS,
		maxPayload: CHANNEL_MESSAGE_MAX,
		perMessageDeflate: false,
		followRedirects: false,
	});
	const stop = () => socket.terminate();
	signal?.addEventListener("abort", stop, { once: true });
	if (signal?.aborted) stop();
	return new Promise((resolve, reject) => {
		socket.on("unexpected-response", (_request, response) => {
			response.resume();
			reject(refusal(response.statusCode ?? 0));
			socket.terminate();
		});
		socket.on("error", (error: NodeJS.ErrnoException) =>
			reject(
				cannot(
					`the hub can't be reached (${error.code ?? "failed"}): try again later`,
					messages.message("hubGone"),
				),
			),
		);
		socket.on("open", () => {
			signal?.removeEventListener("abort", stop);
			// Its first message. pi-env then says the same word back, in bytes.
			socket.send(JSON.stringify({ type: "pi-env", token }));
			resolve({
				write: (data) => {
					if (socket.readyState === WebSocket.OPEN) socket.send(data);
				},
				close: () => socket.close(CLOSE.normal),
			});
		});
		socket.on("message", (data: Buffer, binary) => {
			// pi-env sends bytes only, so this is something else.
			if (binary) events.data(data);
			else socket.terminate();
		});
		socket.on("close", (code) => {
			reject(
				cannot(
					`the machine can't be reached (closed with ${code}): try again later`,
					messages.message("machineFailed"),
				),
			);
			events.end(`the hub closed the connection to the machine (${code})`);
		});
	});
}

/** What the hub's status says of a machine. */
function refusal(status: number) {
	if (status === 404) return cannot("the machine was removed at the hub", messages.message("machineRemoved"));
	if (status === 503) return cannot("the machine is offline: try again later", messages.message("machineOffline"));
	return cannot(`the machine can't be reached (${status}): try again later`, messages.message("machineFailed"));
}

import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";

/** Answers a WebSocket that was asked for with a plain HTTP status, and hangs up without waiting for the other side. */
export function refuseUpgrade(socket: Duplex, status: number): void {
	const head = `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`;
	socket.end(head, () => socket.destroy());
}

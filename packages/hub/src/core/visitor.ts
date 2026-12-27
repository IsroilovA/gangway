// Where a request comes from, for counting tries.

import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import type { Settings } from "./settings.ts";

export function visitorOf(request: IncomingMessage, { addressHeader }: Pick<Settings, "addressHeader">): string {
	const named = addressHeader === undefined ? undefined : request.headers[addressHeader];
	const address = typeof named === "string" ? named : request.socket.remoteAddress;
	return countedAs((address ?? "").trim().slice(0, 100));
}

/** One home has billions of IPv6 addresses, but the first half of all of them is the same. */
export function countedAs(address: string): string {
	const plain = address.replace(/^::ffff:(?=\d+\.)/i, "");
	if (!isIPv6(plain)) return plain;
	const [start = "", end] = plain.toLowerCase().split("::");
	const [first, last] = [start, end].map((half) => (half ? half.split(":") : []));
	const zeros = end === undefined ? [] : Array(8 - (first?.length ?? 0) - (last?.length ?? 0)).fill("0");
	const parts: string[] = [...(first ?? []), ...zeros, ...(last ?? [])];
	return `${parts
		.slice(0, 4)
		.map((part) => Number.parseInt(part, 16).toString(16))
		.join(":")}::/64`;
}

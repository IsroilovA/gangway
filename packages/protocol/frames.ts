// The bytes of HTTP bodies on a link: a header of 18 bytes, then the payload.
//
//   byte 0      2, the format's version
//   byte 1      1 for data, 3 for the end of the body (no payload)
//   bytes 2-17  the channel's UUID
//
// pi-env's format also has 2 for text, which only browser sockets used before they got sockets of their own.

export type Frame = { readonly channel: string; readonly end: boolean; readonly payload: Uint8Array };

const VERSION = 2;
const DATA = 1;
const END = 3;
const HEADER_BYTES = 18;

/** The most payload in one frame. */
export const PART_BYTES = 256 * 1024;

/** The largest message on a link, either way. Whoever sends a larger one loses the link. */
export const LINK_MESSAGE_MAX = PART_BYTES + HEADER_BYTES;

export function encodeData(channel: string, payload: Uint8Array): Uint8Array {
	return encode(channel, DATA, payload);
}

export function encodeEnd(channel: string): Uint8Array {
	return encode(channel, END, new Uint8Array(0));
}

function encode(channel: string, type: number, payload: Uint8Array): Uint8Array {
	const frame = Buffer.allocUnsafe(HEADER_BYTES + payload.byteLength);
	frame[0] = VERSION;
	frame[1] = type;
	frame.write(channel.replaceAll("-", ""), 2, "hex");
	frame.set(payload, HEADER_BYTES);
	return frame;
}

/** The frame in `bytes`, its payload a view of them; `undefined` when it is none. */
export function decodeFrame(bytes: Uint8Array): Frame | undefined {
	if (bytes.byteLength < HEADER_BYTES || bytes[0] !== VERSION) return undefined;
	if (bytes[1] !== DATA && bytes[1] !== END) return undefined;
	const hex = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex", 2, HEADER_BYTES);
	const channel = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
	return { channel, end: bytes[1] === END, payload: bytes.subarray(HEADER_BYTES) };
}

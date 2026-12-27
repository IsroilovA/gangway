// What the hub says at this Pi's address there, to whoever asks. This Pi never hears of it. `undefined`: there is no hub in
// between, as at the local address.

import { OpenPis, PIS_PATH, parsed } from "../../protocol/index.ts";

export async function askHere(): Promise<OpenPis | undefined> {
	try {
		const response = await fetch(PIS_PATH);
		return response.ok ? parsed(await response.text(), OpenPis) : undefined;
	} catch {
		return undefined;
	}
}

// What someone gets at a host's address when what they asked for couldn't be carried there.

import type { IncomingMessage } from "node:http";
import { type Answer, refusal } from "../../core/answer.ts";
import { note } from "../../core/note.ts";
import { loadsInto } from "../../core/sender.ts";
import type { Failure } from "./relay.ts";

const STATUS: Readonly<Record<Failure, number>> = { malformed: 400, offline: 503, busy: 503, failed: 502, silent: 504 };

type For = {
	/** What they may call the host. */
	readonly name: string;
	/** Whether the hub has a list for them. */
	readonly atHub: boolean;
};

export function failure(why: Failure, { name, atHub }: For, request: IncomingMessage, hub: string): Answer {
	if (loadsInto({ method: request.method ?? "", headers: request.headers }) === undefined)
		return refusal(STATUS[why], why);
	const more = { again: true, framer: hub, ...(atHub && { act: { text: "Your Pis", to: hub } }) };
	return why === "offline"
		? note(
				{
					title: `${name} is offline`,
					text: "Its computer may be asleep. This page opens it once it's back.",
					...more,
				},
				503,
			)
		: note({ title: `${name} didn't answer`, text: "This page keeps trying.", ...more }, 502);
}

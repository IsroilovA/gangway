// What the door says to whom it doesn't let in.

import type { Answer } from "../../core/answer.ts";
import { note } from "../../core/note.ts";

const toPis = (hub: string) => ({ act: { text: "Your Pis", to: hub }, framer: hub });

export const noSuchPage = (hub: string): Answer =>
	note({ title: "Nothing here", text: "It was removed, or isn't shared with you.", ...toPis(hub) }, 404);

/** For someone who was in there without an email: signed out, or no longer let in. */
export const noLongerPage: Answer = note(
	{ title: "You no longer have access", text: "To come back, ask for a new link." },
	404,
);

export const oldLinkPage = (hub: string): Answer => note({ title: "This link was already used", ...toPis(hub) }, 403);

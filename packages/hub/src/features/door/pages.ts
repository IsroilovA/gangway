// What the door says to whom it doesn't let in.

import type { Answer } from "../../core/answer.ts";
import { note } from "../../core/note.ts";

const toPis = (hub: string) => ({ text: "Your Pis", to: hub });

export const noSuchPage = (hub: string): Answer =>
	note({ title: "Nothing here", text: "It was removed, or isn't shared with you.", act: toPis(hub) }, 404);

export const oldLinkPage = (hub: string): Answer => note({ title: "This link was already used", act: toPis(hub) }, 403);

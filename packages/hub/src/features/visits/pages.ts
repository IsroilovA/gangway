// What the hub itself says at a Pi's address.

import type { Answer } from "../../core/answer.ts";
import { note } from "../../core/note.ts";

/** For whoever follows one of Pi's invite links. The same for everyone: it says nothing about the Pi. */
export const invitePage = (hub: string): Answer =>
	note(
		{
			title: "Invite links don't work here",
			text: "Ask whoever sent it to add your email, then sign in.",
			act: { text: "Sign in", to: hub },
		},
		403,
	);

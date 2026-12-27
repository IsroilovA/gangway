// Signing in: one button per way in the settings, and why someone wasn't let in. With one way it mostly doesn't show: see
// `straightOn` in `../index.ts`.

import { useState } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import type { Refused, SignInOption } from "../contract.ts";

const REFUSED: Readonly<Record<Refused, string>> = {
	not_invited: "This email has no access here. Ask whoever shares their Pi with you to add it.",
	email_not_verified: "This account can't confirm your email. Sign in another way.",
	email_changed: "This account has a new email. Sign in with the one you used before.",
	account_not_linked: "This account can't confirm your email. Sign in another way.",
	INVALID_TOKEN: "This link no longer works. Make a new one.",
	EXPIRED_TOKEN: "This link no longer works. Make a new one.",
	provider_silent: "The sign-in service isn't answering. Try again in a moment.",
	failed: "Couldn't sign you in. Try again.",
};

const isRefused = (word: string): word is Refused => Object.hasOwn(REFUSED, word);

export const path = "/sign-in";

export function Page() {
	const query = new URLSearchParams(location.search);
	const refused = query.get("error");
	const options = useAsked<readonly SignInOption[]>("/api/sign-in");
	const [picked, setPicked] = useState<string>();
	const [failed, setFailed] = useState<unknown>();
	const signIn = async (provider: string) => {
		setPicked(provider);
		setFailed(undefined);
		try {
			const { url } = await ask<{ url: string }>("POST", "/api/sign-in", {
				provider,
				next: query.get("next") ?? "/",
			});
			location.assign(url);
		} catch (error) {
			setFailed(error);
			setPicked(undefined);
		}
	};
	const problem = failed ?? options.error;
	const said =
		problem !== undefined
			? wordsFor(problem, { provider_silent: REFUSED.provider_silent })
			: refused === null
				? undefined
				: wordsOf(refused);
	return (
		<main className="page middle">
			<img
				alt=""
				className="mark"
				height="56"
				src={new URL("../../../core/web/icon.svg", import.meta.url).href}
				width="56"
			/>
			<h1>Sign in</h1>
			{said === undefined ? null : (
				<p className="problem" role="alert">
					{said}
				</p>
			)}
			<div className="ways">
				{options.value?.map(({ id, label }) => (
					<button
						className="button wide"
						disabled={picked !== undefined}
						key={id}
						onClick={() => signIn(id)}
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			{refused === "not_invited" ? (
				<p className="soft">To use another email, you may have to sign out of the sign-in service first.</p>
			) : null}
			{options.value?.length === 0 ? (
				<p className="soft">
					Sign-in isn't set up yet. To get in, run <code>docker compose exec hub node src/owner-link.ts</code> on
					the server.
				</p>
			) : null}
		</main>
	);
}

const wordsOf = (word: string): string => REFUSED[isRefused(word) ? word : "failed"];

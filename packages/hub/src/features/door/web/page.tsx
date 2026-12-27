// An invite link, opened in a browser that isn't signed in: with an email, or without.

import { Logo } from "../../../core/web/logo.tsx";
import { aloneAt, byEmailAt, JOIN_PAGE } from "../contract.ts";

export const path = JOIN_PAGE;

export function Page() {
	const { search } = location;
	return (
		<main className="page middle">
			<Logo />
			<h1>Join this Pi</h1>
			<p className="soft">Without an email, it opens in this browser only.</p>
			<div className="ways">
				<a className="button wide" href={aloneAt(search)}>
					Continue
				</a>
				<a className="button plain wide" href={byEmailAt(search)}>
					Continue with email
				</a>
			</div>
		</main>
	);
}

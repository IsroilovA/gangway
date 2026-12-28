// What the hub's main pages share: the way from one to the other, who is signed in, and the way out.

import { type ReactNode, useState } from "react";
import type { Me } from "../access.ts";
import { SIGN_IN_PATH } from "../contract.ts";
import { ask, wordsFor } from "./ask.ts";
import { Menu } from "./menu.tsx";
import { useAsked } from "./use-asked.ts";

type Tab = { readonly path: string; readonly tab: string };

export function Frame({ tabs, children }: { readonly tabs: readonly Tab[]; readonly children: (me: Me) => ReactNode }) {
	const { value: me, error } = useAsked<Me>("/api/me");
	const [failed, setFailed] = useState<unknown>();
	const signOut = async (everywhere = false) => {
		try {
			await ask("POST", everywhere ? "/api/sign-out/everywhere" : "/api/sign-out");
			location.assign(SIGN_IN_PATH);
		} catch (problem) {
			setFailed(problem);
		}
	};
	const problem = failed ?? error;
	const theirs = tabs.filter(({ path }) => me?.pages.includes(path));
	return (
		<main className="page">
			{theirs.length < 2 ? null : (
				<nav className="tabs">
					{theirs.map(({ path, tab }) => (
						<a aria-current={path === location.pathname ? "page" : undefined} href={path} key={path}>
							{tab}
						</a>
					))}
				</nav>
			)}
			{problem === undefined ? null : (
				<p className="problem" role="alert">
					{wordsFor(problem)}
				</p>
			)}
			{me === undefined ? null : (
				<>
					{children(me)}
					<footer className="foot">
						<Menu label={me.email} named>
							<button className="menu-item" onClick={() => signOut()} type="button">
								Sign out
							</button>
							<button className="menu-item" onClick={() => signOut(true)} type="button">
								Sign out everywhere
							</button>
						</Menu>
					</footer>
				</>
			)}
		</main>
	);
}

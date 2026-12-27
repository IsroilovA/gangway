// The published pages: open one, see and say who may read it, delete it.

import { RandomLabel } from "@gangway/protocol";
import { useState } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import { Dialog } from "../../../core/web/dialog.tsx";
import { Menu } from "../../../core/web/menu.tsx";
import { useAsked } from "../../../core/web/use-asked.ts";
import type { Published } from "../contract.ts";

const SAID_MS = 2_000;

export const path = "/pages";
export const tab = "Pages";

export function Page() {
	const { value: list, error, again } = useAsked<readonly Published[]>("/api/pages", true);
	const [failed, setFailed] = useState<unknown>();
	const [changing, setChanging] = useState<string>();
	/** What came of copying a link, for a moment in the place of what its row says. */
	const [copied, setCopied] = useState<{ readonly id: string; readonly said: string }>();
	const [deleting, setDeleting] = useState<Published>();
	const setPublic = async ({ page: id, public: was }: Published) => {
		setChanging(id);
		setFailed(undefined);
		await ask("POST", `/api/pages/${id}`, { public: !was }).catch(setFailed);
		await again();
		setChanging(undefined);
	};
	const copy = async ({ page: id, address }: Published) => {
		const said = await navigator.clipboard.writeText(address).then(
			() => "Link copied",
			() => "Couldn't copy the link",
		);
		setCopied({ id, said });
		setTimeout(setCopied, SAID_MS);
	};
	const problem = failed ?? error;
	return (
		<>
			<h1 className="unseen">Published pages</h1>
			{problem === undefined ? null : (
				<p className="problem" role="alert">
					{wordsFor(problem)}
				</p>
			)}
			{list?.length === 0 ? (
				<section className="card">
					<p>No pages yet. Ask an agent to publish something, such as a report.</p>
				</section>
			) : null}
			{list === undefined || list.length === 0 ? null : (
				<ul className="list">
					{list.map((page) => (
						<li className="row" key={page.page}>
							<a className="row-main" href={page.address} rel="noreferrer" target="_blank">
								<span className="row-text">
									<span className="row-name cut">{page.title}</span>
									<span aria-live="polite" className="row-more cut">
										{copied?.id === page.page ? copied.said : about(page)}
									</span>
								</span>
							</a>
							<button
								aria-checked={page.public}
								aria-label={`Public: ${page.title}`}
								className="switch"
								disabled={changing !== undefined}
								onClick={() => void setPublic(page)}
								role="switch"
								type="button"
							>
								Public
								<span className="switch-track" />
							</button>
							<Menu label={`More for ${page.title}`}>
								<button className="menu-item" onClick={() => void copy(page)} type="button">
									Copy link
								</button>
								<button className="menu-item danger" onClick={() => setDeleting(page)} type="button">
									Delete
								</button>
							</Menu>
						</li>
					))}
				</ul>
			)}
			{list?.length ? <p className="hint">Anyone with the link can open a public page.</p> : null}
			{deleting === undefined ? null : (
				<Dialog
					act="Delete"
					danger
					onAct={() => ask("DELETE", `/api/pages/${deleting.page}`)}
					onClose={() => {
						setDeleting(undefined);
						void again();
					}}
					title={`Delete ${deleting.title}?`}
				>
					<p>Its link stops working. The files on the Pi stay.</p>
				</Dialog>
			)}
		</>
	);
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** A name was chosen to be recognized by. A random address says nothing. */
const about = ({ page, address, pi, published_at: at }: Published): string =>
	[RandomLabel(page) ? [] : new URL(address).host, pi ?? "Removed Pi", WHEN.format(at)].flat().join(" · ");

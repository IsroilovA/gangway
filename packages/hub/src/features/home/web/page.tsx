// The list of Pis: open one, connect another, rename or remove one.

import type { OpenPi } from "@gangway/protocol";
import { useEffect } from "react";
import type { Me } from "../../../core/access.ts";
import { wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import { appAt } from "../../app/contract.ts";
import { keepOnly } from "../../app/web/notifications/subscriptions.ts";
import { onTap } from "../../app/web/notifications/taps.ts";
import { EnterCode } from "../../hosts/web/enter-code.tsx";
import { HostList } from "../../hosts/web/host-list.tsx";

/** From a home screen: there a Pi's own address would open another browser. */
const isApp = matchMedia("(display-mode: standalone)").matches;

export const path = "/";
export const tab = "Pis";

export function Page({ me }: { readonly me: Me }) {
	const { value: list, error, again } = useAsked<readonly OpenPi[]>("/api/pis", true);
	useEffect(
		() =>
			isApp
				? onTap((url) => {
						location.assign(url);
						return true;
					})
				: undefined,
		[],
	);
	// One that was removed, here or elsewhere, notifies in this browser no more.
	useEffect(() => {
		if (list !== undefined) void keepOnly(list);
	}, [list]);
	return (
		<>
			{/* The owner's tabs say it. A guest has none. */}
			<h1 className={me.owner ? "unseen" : undefined}>Your Pis</h1>
			{error === undefined ? null : (
				<p className="problem" role="alert">
					{wordsFor(error)}
				</p>
			)}
			{list === undefined ? null : list.length > 0 ? (
				<>
					<HostList
						changes={
							me.owner
								? {
										removing: <p>It closes wherever it is open, for guests too. Nothing on it is deleted.</p>,
										onChanged: again,
									}
								: undefined
						}
						hosts={list}
						leadsTo={isApp ? appAt : undefined}
						stale={error !== undefined}
					/>
					{me.owner ? (
						<a className="button plain" href="/connect">
							Connect a Pi
						</a>
					) : null}
				</>
			) : me.owner ? (
				<section className="card">
					<h2>Connect your first Pi</h2>
					<EnterCode />
				</section>
			) : (
				<p>No Pi is shared with this email yet.</p>
			)}
		</>
	);
}

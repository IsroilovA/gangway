// The list of computers: add one with a command, rename or remove one.

import { useEffect, useState } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import { HostList } from "../../hosts/web/host-list.tsx";
import type { Command, Computer } from "../contract.ts";

const LOOK_MS = 1_000;

export const path = "/computers";
export const tab = "Computers";

export function Page() {
	const { value: list, error, again } = useAsked<readonly Computer[]>("/api/computers", LOOK_MS);
	/** The computers that were here when adding began: another one is the one being added. */
	const [before, setBefore] = useState<ReadonlySet<string>>();
	/** The one that just came. */
	const [added, setAdded] = useState<string>();
	const came = before && list?.find(({ id, online }) => online && !before.has(id));
	if (came !== undefined) {
		setAdded(came.name);
		setBefore(undefined);
	}
	const isEmpty = list?.length === 0;
	const add = () => {
		setAdded(undefined);
		setBefore(new Set(list?.filter(({ online }) => online).map(({ id }) => id)));
	};
	return (
		<>
			<h1 className="unseen">Your computers</h1>
			{error === undefined ? null : (
				<p className="problem" role="alert">
					{wordsFor(error)}
				</p>
			)}
			{list === undefined || isEmpty ? null : (
				<HostList changes={{ removing: REMOVING, onChanged: again }} hosts={list} stale={error !== undefined} />
			)}
			{added === undefined || isEmpty ? null : (
				<output className="card">
					<b>{added}</b> was added. In Pi, choose it as the place for a new project.
				</output>
			)}
			{before !== undefined ? (
				<Add onClose={() => setBefore(undefined)} />
			) : list === undefined ? null : isEmpty ? (
				<section className="card stack">
					<p>Let your Pis work on a computer that has no Pi of its own.</p>
					<button className="button" onClick={add} type="button">
						Add a computer
					</button>
				</section>
			) : (
				<button className="button plain" onClick={add} type="button">
					Add a computer
				</button>
			)}
		</>
	);
}

const REMOVING = (
	<>
		<p>Everything your Pis run there stops. Its files stay.</p>
		<p className="soft">To uninstall pi-env too, run this there:</p>
		<code className="copy">~/.gangway/pi-env/bin/pi-env uninstall --state ~/.gangway/pi-env</code>
	</>
);

function Add({ onClose }: { readonly onClose: () => void }) {
	const [given, setGiven] = useState<Command>();
	const [failed, setFailed] = useState<unknown>();
	const [copy, setCopy] = useState("Copy");
	const [isOver, setOver] = useState(false);
	// A new command for each time this is shown, and when the last one ran out.
	useEffect(() => {
		if (given !== undefined || failed !== undefined) return;
		ask<Command>("POST", "/api/computers/command").then(setGiven, setFailed);
	}, [given, failed]);
	useEffect(() => {
		if (given === undefined) return;
		const timer = setTimeout(setOver, given.until - Date.now(), true);
		return () => clearTimeout(timer);
	}, [given]);
	const renew = () => {
		setCopy("Copy");
		setOver(false);
		setFailed(undefined);
		setGiven(undefined);
	};
	const isShown = given !== undefined && !isOver && failed === undefined;
	return (
		<section className="card stack">
			<h2>Add a computer</h2>
			{failed === undefined ? null : (
				<p className="problem" role="alert">
					{wordsFor(failed)}
				</p>
			)}
			{isOver && failed === undefined ? <p>This command has expired.</p> : null}
			{isShown ? (
				<>
					<p>
						<b>Whoever controls this hub will control that computer.</b>
					</p>
					<p>
						Paste this into a terminal on that computer, a Mac or Linux, as the user your Pis should work as.{" "}
						{given.trying
							? "This hub is only for trying: nothing is installed, and Ctrl-C there ends it."
							: "It installs pi-env, which starts with the computer."}
					</p>
					<code className="copy">{given.command}</code>
					<output className="soft">Waiting for the computer…</output>
				</>
			) : null}
			<div className="acts">
				<button className="button plain" onClick={onClose} type="button">
					Close
				</button>
				{isShown ? (
					<button
						className="button"
						onClick={() =>
							navigator.clipboard.writeText(given.command).then(
								() => setCopy("Copied"),
								() => setCopy("Couldn't copy"),
							)
						}
						type="button"
					>
						{copy}
					</button>
				) : isOver || failed !== undefined ? (
					<button className="button" onClick={renew} type="button">
						New command
					</button>
				) : null}
			</div>
		</section>
	);
}

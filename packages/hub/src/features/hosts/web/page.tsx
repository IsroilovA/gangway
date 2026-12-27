// Connecting a Pi: enter the code it shows, see what it is, approve it. The code is in this page's address, by Pi's own
// link or from the field.

import type { OpenPi } from "@gangway/protocol";
import { useEffect, useState } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import { useAsked } from "../../../core/web/use-asked.ts";
import type { Waiting } from "../contract.ts";
import { EnterCode } from "./enter-code.tsx";

export const path = "/connect";

/** The Pi asks every five seconds, and then connects. One that doesn't come is offline in the list. */
const COMES_MS = 12_000;

const WORDS = {
	no_such_code: "This code is wrong or has expired. Check it, or get a new one in Pi.",
};

export function Page() {
	const code = new URLSearchParams(location.search).get("code");
	const [found, setFound] = useState<Waiting>();
	const [failed, setFailed] = useState<unknown>();
	const [pending, setPending] = useState(false);
	useEffect(() => {
		if (code !== null) ask<Waiting>("POST", "/api/pairings/find", { code }).then(setFound, setFailed);
	}, [code]);
	const [isApproved, setApproved] = useState(false);
	const approve = async () => {
		setPending(true);
		try {
			await ask("POST", "/api/pairings/approve", { code: found?.code });
			setApproved(true);
		} catch (error) {
			setFailed(error);
			setFound(undefined);
			setPending(false);
		}
	};
	if (isApproved && found !== undefined) return <Connecting {...found} />;
	return (
		<main className="page narrow">
			<a className="back" href="/">
				‹ Your Pis
			</a>
			{found !== undefined ? (
				<>
					<h1>Connect {found.name}?</h1>
					<p className="card compare">
						Only if your Pi shows this code:
						<strong className="code">{found.code}</strong>
					</p>
					<p>It can then work on every computer at this hub.</p>
					<p className="soft">Its address will be {new URL(found.address).host}.</p>
					<div className="acts">
						<a className="button plain" href="/">
							Cancel
						</a>
						<button className="button" disabled={pending} onClick={approve} type="button">
							Connect
						</button>
					</div>
				</>
			) : code !== null && failed === undefined ? null : (
				<>
					<h1>Connect a Pi</h1>
					{failed === undefined ? null : (
						<p className="problem" role="alert">
							{wordsFor(failed, WORDS)}
						</p>
					)}
					<EnterCode given={code ?? ""} />
				</>
			)}
		</main>
	);
}

/** Until the Pi is there, and then the list: before that, it would call the Pi offline. */
function Connecting({ name, address }: Waiting) {
	const { value: pis } = useAsked<readonly OpenPi[]>("/api/pis", true);
	const isHere = pis?.some((pi) => pi.address === address && pi.online) === true;
	useEffect(() => {
		const timer = setTimeout(() => location.assign("/"), isHere ? 0 : COMES_MS);
		return () => clearTimeout(timer);
	}, [isHere]);
	return (
		<main className="page narrow">
			<h1>Connecting {name}…</h1>
		</main>
	);
}

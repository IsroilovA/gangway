// Connecting a Pi: enter the code it shows, see what it is, approve it. The code is in this page's address, by Pi's own
// link or from the field.

import { useEffect, useState } from "react";
import { ask, wordsFor } from "../../../core/web/ask.ts";
import type { Waiting } from "../contract.ts";
import { EnterCode } from "./enter-code.tsx";

export const path = "/connect";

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
	const approve = async () => {
		setPending(true);
		try {
			await ask("POST", "/api/pairings/approve", { code: found?.code });
			location.assign("/");
		} catch (error) {
			setFailed(error);
			setFound(undefined);
			setPending(false);
		}
	};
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

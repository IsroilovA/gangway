// How a Pi gets here: what to do in it, and a field for the code it then shows. Pi's own button brings the code along,
// so the field is for a Pi on another computer.

import { approvalPath } from "@gangway/protocol";
import { type FormEvent, useState } from "react";
import { PLUGIN } from "../contract.ts";

export function EnterCode({ given = "" }: { readonly given?: string }) {
	const [code, setCode] = useState(given);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		location.assign(approvalPath(code));
	};
	return (
		<form onSubmit={submit}>
			<ol className="steps">
				<li>
					In Pi, open <b>Plugins → Add plugin</b> and enter: <code className="copy">{PLUGIN}</code>
				</li>
				<li>
					Open <b>Settings → Global → Gangway</b> and enter this address:{" "}
					<code className="copy">{location.origin}</code>
				</li>
				<li>
					<label htmlFor="code">Enter the code Pi shows:</label>
					<input
						autoCapitalize="characters"
						autoComplete="off"
						className="code"
						id="code"
						maxLength={20}
						onChange={(event) => setCode(event.target.value)}
						placeholder="XXXX-XXXX"
						spellCheck={false}
						value={code}
					/>
				</li>
			</ol>
			<button className="button wide" disabled={code.trim() === ""} type="submit">
				Continue
			</button>
		</form>
	);
}

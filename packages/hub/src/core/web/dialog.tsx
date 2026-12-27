// One question over the page, with one thing to do about it. Shown as long as it is mounted.

import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { wordsFor } from "./ask.ts";

type Props = {
	readonly title: string;
	/** What its button says. */
	readonly act: string;
	/** Something is lost by it. */
	readonly danger?: boolean;
	/** It can't be done yet. */
	readonly disabled?: boolean;
	readonly children: ReactNode;
	/** Does it. The dialog closes once it is done, and says so when it fails. */
	readonly onAct: () => Promise<void>;
	readonly onClose: () => void;
};

export function Dialog({ title, act, danger = false, disabled = false, children, onAct, onClose }: Props) {
	const [failed, setFailed] = useState<unknown>();
	const [pending, setPending] = useState(false);
	const shown = useRef<HTMLDialogElement>(null);
	const show = (dialog: HTMLDialogElement | null) => {
		shown.current = dialog;
		if (dialog !== null && !dialog.open) dialog.showModal();
	};
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setPending(true);
		try {
			await onAct();
			shown.current?.close();
		} catch (error) {
			setFailed(error);
			setPending(false);
		}
	};
	return (
		<dialog aria-label={title} className="card" onClose={onClose} ref={show}>
			<form onSubmit={submit}>
				<h2>{title}</h2>
				{children}
				{failed === undefined ? null : (
					<p className="problem" role="alert">
						{wordsFor(failed)}
					</p>
				)}
				<div className="acts">
					<button className="button plain" onClick={() => shown.current?.close()} type="button">
						Cancel
					</button>
					<button className={danger ? "button danger" : "button"} disabled={disabled || pending} type="submit">
						{act}
					</button>
				</div>
			</form>
		</dialog>
	);
}

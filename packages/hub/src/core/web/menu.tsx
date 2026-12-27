// The "…" of a row, or a name to press, with what can be done about it: buttons, each with the class `menu-item`. The browser's own
// popover: it closes by itself on a press beside it and on Escape.

import { type ReactNode, type ToggleEvent, useId, useRef } from "react";

type Props = {
	readonly label: string;
	/** Shows the label in place of the "…". */
	readonly named?: boolean;
	readonly children: ReactNode;
};

export function Menu({ label, named = false, children }: Props) {
	const id = useId();
	const button = useRef<HTMLButtonElement>(null);
	const place = ({ newState, currentTarget: menu }: ToggleEvent<HTMLDivElement>) => {
		const at = button.current?.getBoundingClientRect();
		if (newState !== "open" || at === undefined) return;
		const below = at.bottom < innerHeight * 0.7;
		menu.style.top = below ? `${at.bottom}px` : "auto";
		menu.style.bottom = below ? "auto" : `${innerHeight - at.top}px`;
		if (named) menu.style.left = `${at.left}px`;
		else menu.style.right = `${document.documentElement.clientWidth - at.right}px`;
		// It would stay where it is while its row leaves.
		addEventListener("scroll", () => menu.hidePopover(), { once: true, passive: true });
	};
	return (
		<>
			<button
				aria-label={label}
				className={named ? "quiet named" : "quiet more"}
				popoverTarget={id}
				ref={button}
				type="button"
			>
				{named ? (
					<span className="cut">{label}</span>
				) : (
					<svg aria-hidden="true" fill="currentColor" height="20" viewBox="0 0 20 20" width="20">
						<circle cx="4" cy="10" r="1.6" />
						<circle cx="10" cy="10" r="1.6" />
						<circle cx="16" cy="10" r="1.6" />
					</svg>
				)}
			</button>
			{/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the buttons in it act; whichever was pressed, it closes. */}
			<div
				className="menu"
				id={id}
				onBeforeToggle={place}
				onClick={(event) => event.currentTarget.hidePopover()}
				popover="auto"
			>
				{children}
			</div>
		</>
	);
}

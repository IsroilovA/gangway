// Gangway's logo as an icon beside Pi's own: the four linked tiles without their letters, which are too small there, in
// Pi's logo colours.

export function GangwayLogo() {
	return (
		<svg
			aria-hidden="true"
			style={{
				display: "block",
				flex: "none",
				inlineSize: "var(--semantic-dimension-size-icon)",
				blockSize: "var(--semantic-dimension-size-icon)",
			}}
			viewBox="0 0 20 20"
		>
			<path d="M8 5h4M8 15h4M5 8v4M15 8v4" stroke="currentColor" strokeWidth="2" />
			<rect height="6" rx="1" style={{ fill: "var(--semantic-color-logo-symbol-2)" }} width="6" x="2" y="2" />
			<rect height="6" rx="1" style={{ fill: "var(--semantic-color-logo-symbol-1)" }} width="6" x="12" y="2" />
			<rect height="6" rx="1" style={{ fill: "var(--semantic-color-logo-symbol-4)" }} width="6" x="2" y="12" />
			<rect height="6" rx="1" style={{ fill: "var(--semantic-color-logo-symbol-3)" }} width="6" x="12" y="12" />
		</svg>
	);
}

// A small page of the hub's own at an address below the domain, where the web app isn't. Plain HTML.

import { readFileSync } from "node:fs";
import { type Answer, hashSource, page } from "./answer.ts";

const STYLE = `${readFileSync(new URL("web/colors.css", import.meta.url), "utf8")}
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif;
	background: var(--ground); color: var(--text); }
main { max-width: 24rem; padding: 2rem 1.5rem; text-align: center; }
h1 { margin: 0; font-size: 1.25rem; font-weight: 600; text-wrap: balance; }
p { margin: .5rem 0 0; color: var(--soft); text-wrap: pretty; }
a { display: inline-block; margin-top: 1.5rem; padding: .625rem 1.25rem; border-radius: .625rem; text-decoration: none; font-weight: 500;
	background: var(--accent-fill); color: var(--on-accent); }
`;

const POLICY = `default-src 'none'; style-src ${hashSource(STYLE)}; base-uri 'none'`;

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escaped = (text: string): string => text.replace(/[&<>"]/g, (letter) => ESCAPES[letter] ?? letter);

type Note = {
	readonly title: string;
	readonly text?: string;
	/** Its button. It leads out of the hub's frame. */
	readonly act?: { readonly text: string; readonly to: string };
	/** The hub's address, where its frame may show the note. */
	readonly framer?: string;
	readonly again?: boolean;
};

/** `again`: the page loads itself again every few seconds, so it goes on by itself. */
export function note({ title, text, act, framer = "'none'", again = false }: Note, status: number): Answer {
	const refresh = again ? '<meta http-equiv="refresh" content="2">' : "";
	const button = act === undefined ? "" : `<a href="${escaped(act.to)}" target="_top">${escaped(act.text)}</a>`;
	const more = text === undefined ? "" : `<p>${escaped(text)}</p>`;
	const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${refresh}
<title>${escaped(title)}</title><style>${STYLE}</style>
<main><h1>${escaped(title)}</h1>${more}${button}</main></html>`;
	const answer = page(html, status);
	const policy = `${POLICY}; frame-ancestors ${framer}`;
	return { ...answer, headers: [...answer.headers, ["content-security-policy", policy]] };
}

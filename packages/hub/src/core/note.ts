// A small page of the hub's own at an address below the domain, where the web app isn't. Plain HTML.

import { type Answer, hashSource, page } from "./answer.ts";

const STYLE = `
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif;
	background: light-dark(#fcfcfc, #1b1b1b); color: light-dark(#1c1c1a, #ecece8); }
main { max-width: 24rem; padding: 2rem 1.5rem; text-align: center; }
h1 { margin: 0; font-size: 1.25rem; font-weight: 600; text-wrap: balance; }
p { margin: .5rem 0 0; color: light-dark(#5f5f59, #a5a59d); text-wrap: pretty; }
a { display: inline-block; margin-top: 1.5rem; padding: .625rem 1.25rem; border-radius: .625rem; text-decoration: none; font-weight: 500;
	background: light-dark(#1f6f5c, #6fc3ab); color: light-dark(#fff, #10231d); }
`;

const POLICY = `default-src 'none'; style-src ${hashSource(STYLE)}; base-uri 'none'`;

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escaped = (text: string): string => text.replace(/[&<>"]/g, (letter) => ESCAPES[letter] ?? letter);

type Note = {
	readonly title: string;
	readonly text?: string;
	/** Its button. `hub`: the hub's address, where it leads, out of the hub's frame, which may show the note. */
	readonly act?: { readonly text: string; readonly hub: string };
	readonly again?: boolean;
};

/** `again`: the page loads itself again every few seconds, so it goes on by itself. */
export function note({ title, text, act, again = false }: Note, status: number): Answer {
	const refresh = again ? '<meta http-equiv="refresh" content="2">' : "";
	const button = act === undefined ? "" : `<a href="${escaped(act.hub)}" target="_top">${escaped(act.text)}</a>`;
	const more = text === undefined ? "" : `<p>${escaped(text)}</p>`;
	const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${refresh}
<title>${escaped(title)}</title><style>${STYLE}</style>
<main><h1>${escaped(title)}</h1>${more}${button}</main></html>`;
	const answer = page(html, status);
	const policy = `${POLICY}; frame-ancestors ${act?.hub ?? "'none'"}`;
	return { ...answer, headers: [...answer.headers, ["content-security-policy", policy]] };
}

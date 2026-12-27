// The hub's web app, as the server sees it: one built page for all its addresses, and its files. Each feature says where
// its own page is and who may see it.

import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { judge, type Me } from "./access.ts";
import { type Answer, json, page, refusal } from "./answer.ts";
import type { Feature } from "./feature.ts";
import { route } from "./route.ts";

const TYPES: Readonly<Record<string, string>> = {
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".svg": "image/svg+xml",
};

/** `folder`: what `npm run build` made. Read once: the files of one build belong together. */
export function webApp(folder: string, features: readonly Feature[]): Feature {
	let shell: string;
	let assets: ReadonlyMap<string, Answer>;
	try {
		shell = readFileSync(join(folder, "index.html"), "utf8");
		const names = readdirSync(join(folder, "assets"));
		assets = new Map(names.map((name) => [name, asset(join(folder, "assets", name))]));
	} catch {
		throw new Error("The hub's pages aren't built yet: npm run build");
	}
	const pages = features.flatMap((feature) => feature.pages ?? []);
	return {
		routes: [
			...pages.map(({ path, access, skip }) =>
				route({
					method: "GET",
					path,
					access,
					...(skip && { limit: skip.limit, beyond: page(shell) }),
					handle: async (ask) => (await skip?.to(ask)) ?? page(shell),
				}),
			),
			route({
				method: "GET",
				path: "/api/me",
				access: "signed-in",
				handle: ({ person }) => {
					const seen = pages.filter(
						({ access }) => judge(access, { person, host: undefined }, undefined) === "allow",
					);
					const { email, owner } = person;
					return json({ email, owner, pages: seen.map(({ path }) => path) } satisfies Me);
				},
			}),
			route({
				method: "GET",
				path: "/assets/:name",
				access: "public",
				handle: ({ params }) => assets.get(params.name) ?? refusal(404, "not_found"),
			}),
		],
	};
}

/** The build puts a hash in each name, so a browser may keep one for good. */
const asset = (path: string): Answer => ({
	status: 200,
	headers: [
		["content-type", TYPES[extname(path)] ?? "application/octet-stream"],
		["cache-control", "public, max-age=31536000, immutable"],
	],
	body: readFileSync(path),
});

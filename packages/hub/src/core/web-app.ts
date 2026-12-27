// The hub's web app, as the server sees it: one built page for all its addresses, and its files. Each feature says where
// its own page is and who may see it.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { judge, type Me } from "./access.ts";
import { type Answer, json, page, refusal } from "./answer.ts";
import type { Feature, WebPage } from "./feature.ts";
import { fileAnswer, homeScreenIn } from "./files.ts";
import { PAGE_POLICY } from "./front-door.ts";
import { route } from "./route.ts";

/** The build puts a hash in each name, so a browser may keep one for good. */
const FOR_GOOD = "public, max-age=31536000, immutable";

/** `folder`: what `npm run build` made. Read once: the files of one build belong together. */
export function webApp(folder: string, features: readonly Feature[]): Feature {
	let shell: string;
	let assets: ReadonlyMap<string, Answer>;
	let homeScreen: ReadonlyMap<string, Answer>;
	try {
		shell = readFileSync(join(folder, "index.html"), "utf8");
		const names = readdirSync(join(folder, "assets"));
		assets = new Map(names.map((name) => [name, fileAnswer(join(folder, "assets", name), FOR_GOOD)]));
		homeScreen = homeScreenIn(folder);
	} catch {
		throw new Error("The hub's pages aren't built yet: npm run build");
	}
	const pages = features.flatMap((feature) => feature.pages ?? []);
	const shown = ({ frames }: WebPage): Answer => {
		const answer = page(shell);
		if (frames === undefined) return answer;
		const policy = `${PAGE_POLICY}; frame-src ${frames}`;
		return { ...answer, headers: [...answer.headers, ["content-security-policy", policy]] };
	};
	return {
		routes: [
			...pages.map((each) =>
				route({
					method: "GET",
					path: each.path,
					access: each.access,
					...(each.skip && { limit: each.skip.limit, beyond: shown(each) }),
					handle: async (ask) => (await each.skip?.to(ask)) ?? shown(each),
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
					const { who, owner } = person;
					return json({ email: who.id, owner, pages: seen.map(({ path }) => path) } satisfies Me);
				},
			}),
			route({
				method: "GET",
				path: "/assets/:name",
				access: "public",
				handle: ({ params }) => assets.get(params.name) ?? refusal(404, "not_found"),
			}),
			...[...homeScreen].map(([path, answer]) =>
				route({ method: "GET", path, access: "public", handle: () => answer }),
			),
		],
	};
}

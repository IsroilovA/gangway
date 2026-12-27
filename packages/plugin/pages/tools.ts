// The agents' tools: publish, list, delete. They run in the session's worker, which knows where the agent works. The
// rest is the server's (`server.ts`).

import {
	arr,
	bool,
	type Context,
	contribute,
	described,
	type FacetHost,
	type FacetSelf,
	obj,
	opt,
	type PiRoamPrincipal,
	resolvedPath,
	str,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	SessionHarness,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { cannot } from "../cannot.ts";
import { gangwayPlugin } from "../plugin.ts";
import { DELETE, LIST, PAGE_SWITCHES, PagesKind, PageTools, PUBLISH, Publication, PublishedPage } from "./contract.ts";

type LocationOf = (conversation: ConversationId, context: Context) => Promise<Location | undefined>;

const PAGE = `\`page\` from ${LIST} or ${PUBLISH}.`;

export function pageTools(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): void {
	switchesTools(self, PagesKind, {
		description:
			"Published pages: a folder with an index.html (a report, a small site) on the web, private or public.",
		names: PAGE_SWITCHES,
		seed: "Published pages",
	});
	// Which session this is and where it works are read from registries, which only an object of its own can.
	contribute(host, gangwayPlugin.id("page-tools"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const harness = part.registry(SessionHarness);
		const locationOf: LocationOf = async (conversation, context) =>
			harness.value?.location(conversationKey(conversation), context);
		switchedTools(part, PagesKind, [
			defineTool({
				name: PUBLISH,
				description:
					"Publish a folder with an index.html at its top, or one HTML file, as a web page. Its files link to each " +
					"other by relative paths. The hub keeps a copy: to change a page, publish all of it again with `page`. Its " +
					"link and who may read it stay, unless you give `name` or `public`. Dot files are left out (`leftOut`). " +
					"At most 1000 files, 50 MB each, 90 MB together.",
				parameters: obj({
					path: described(
						str({ min: 1, max: 4096 }),
						"The folder or HTML file: relative to your working directory, or full, not from `~`.",
					),
					title: described(str({ min: 1, max: 100 }), "One line, for the owner's list of pages."),
					public: opt(
						described(
							bool(),
							"true: anyone with the link can read all of its files. Only when the person asked. A new page " +
								"is private: for the owner alone, signed in.",
						),
					),
					name: opt(
						described(
							str(),
							"`report`: at report.<domain>. At most 30 lowercase letters, digits and single dashes inside. Only when " +
								"the person gave or asked for one, or the page is meant to be shared. Names can be guessed: none for " +
								"a public page that only people with the link should find. With `page`: moves it, and the old link " +
								"stops.",
						),
					),
					page: opt(described(str(), `The page to replace: ${PAGE}`)),
				}),
				structuredOutputSchema: Publication,
				execute: async ({ path, ...said }, api, context) => {
					const location = await locationOf(api.conversationId, context);
					if (location === undefined)
						throw cannot("this conversation works on no machine, so it has no files to publish");
					const full = path.startsWith("~") ? undefined : resolvedPath(location.folder, path);
					if (full === undefined) throw cannot("`path` from ~ is not known here: give it relative or full");
					return answered(
						await chord(
							async (ctx) =>
								(await ctx.get(PageTools, { session })).publish(
									{ machine: location.machine, path: full, ...said },
									ctx,
								),
							context,
						),
					);
				},
			}),
			defineTool({
				name: LIST,
				description: "The pages this Pi published, newest first, with their links.",
				parameters: obj({}),
				structuredOutputSchema: obj({ pages: arr(PublishedPage) }),
				replay: "safe",
				execute: async (_args, _api, context) =>
					answered(await chord(async (ctx) => (await ctx.get(PageTools, { session })).list({}, ctx), context)),
			}),
			defineTool({
				name: DELETE,
				description: "Delete a page: its link stops at once. Only when the person asked.",
				parameters: obj({ page: described(str(), PAGE) }),
				structuredOutputSchema: obj({}),
				execute: async ({ page }, _api, context) => {
					await chord(async (ctx) => (await ctx.get(PageTools, { session })).delete({ page }, ctx), context);
					return answered({});
				},
			}),
		]);
	});
}

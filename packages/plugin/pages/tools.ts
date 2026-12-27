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

const PAGE = `A page's id, from ${LIST} or a publish's answer.`;

export function pageTools(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): void {
	switchesTools(self, PagesKind, {
		description:
			"Published pages: put a folder with an index.html (a report, a small site) on the web at a link of its own, " +
			"for the owner alone or for anyone.",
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
					"Publishes a folder of files as a page at the owner's hub, and answers its link. The folder has an " +
					"index.html at its top, and all it needs beside it (images, more pages, files to download), linked with " +
					"relative paths. One HTML file alone works too. The hub keeps a copy: later changes show only when you " +
					"publish again with `page`, which replaces all of it behind the same link. Private by default: only the " +
					"owner can open it, signed in at the hub. Make it public only when the person asked for that: then anyone " +
					"with the link can read all files in it. Files and folders whose name starts with a dot are left out " +
					"(`leftOut`). At most 1000 files, 50 MB each and 90 MB together.",
				parameters: obj({
					path: described(
						str({ min: 1, max: 4096 }),
						"The folder, or one HTML file: relative to your working directory, or full.",
					),
					title: described(str({ min: 1, max: 100 }), "What the owner's list of pages calls it."),
					public: opt(
						described(
							bool(),
							"true: anyone with the link may read it, without signing in. Only when the person asked for it. " +
								"Left out: a new page is private, and one you replace stays as it is.",
						),
					),
					name: opt(
						described(
							str(),
							"The first part of its address, such as `report`: lowercase letters, digits and single dashes inside, at " +
								"most 30 characters. Only when the person gave or asked for one, or the page is meant to be shared. Given " +
								"with `page`, that moves there and its old link stops. A name can be guessed: leave it out when only " +
								"people with the link should find a public page. Left out: a random address, or the one `page` has.",
						),
					),
					page: opt(described(str(), `The page to replace. ${PAGE} Left out: a new page with a new link.`)),
				}),
				structuredOutputSchema: Publication,
				execute: async ({ path, ...said }, api, context) => {
					const location = await locationOf(api.conversationId, context);
					if (location === undefined)
						throw cannot("this conversation works on no machine, so there are no files to publish");
					const full = path.startsWith("~") ? undefined : resolvedPath(location.folder, path);
					if (full === undefined) throw cannot("give `path` relative or full, not from ~");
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
				description:
					"Lists the pages this Pi has published, the newest first, with their links and who may read them.",
				parameters: obj({}),
				structuredOutputSchema: obj({ pages: arr(PublishedPage) }),
				replay: "safe",
				execute: async (_args, _api, context) =>
					answered(await chord(async (ctx) => (await ctx.get(PageTools, { session })).list({}, ctx), context)),
			}),
			defineTool({
				name: DELETE,
				description:
					"Deletes a page this Pi has published. Its link stops working at once, for good. Only when the person asked for it.",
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

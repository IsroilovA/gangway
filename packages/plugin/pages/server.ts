// Publishing for a session's agents: reads their files on the machine they work on, and sends them to the hub with this
// Pi's secret. The hub gives this Pi only its own pages.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Caller,
	type Context,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	LABEL_MAX,
	Label,
	PAGES_MAX,
	PageHead,
	PageId,
	PageInfo,
	PageList,
	pagePath,
	pagesPath,
	TITLE_MAX,
} from "../../protocol/index.ts";
import { cannot } from "../cannot.ts";
import { Connection } from "../connection/connection.ts";
import { askHub, type HubAnswer, nothing } from "../connection/hub-api.ts";
import { gangwayPlugin } from "../plugin.ts";
import { PAGE_SWITCHES, PagesKind, PageTools, type PublishedPage } from "./contract.ts";
import { bytesOf, readFolder } from "./folder.ts";

const PageSwitches = gangwayPlugin.thingValue(PagesKind, "page-switches", switchesValue(PAGE_SWITCHES));

export function servePages(host: FacetHost<PiRoamPrincipal>): void {
	serveToolSwitches(host, PagesKind, PAGE_SWITCHES, PageSwitches);
	host.serve(
		PageTools,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const connection = self.get(Connection, {});
			const agents: Caller = { kind: "agent", session };
			const hub = async (ctx: Context) => {
				const joined = await connection.membership({}, ctx);
				if (joined === null)
					throw cannot("this Pi isn't connected to a hub. Its owner connects it in Settings, under Gangway");
				return joined;
			};
			return {
				publish: async ({ machine, path, page, ...said }, ctx) => {
					if (page !== undefined && !PageId(page)) throw noSuchPage();
					if (said.name !== undefined && !Label(said.name))
						throw cannot(
							`a name is lowercase letters, digits and single dashes inside, at most ${LABEL_MAX} characters`,
						);
					const { hub: at, host: id, secret } = await hub(ctx);
					checkMachine(machine, agents, await machineAnswer(things, session, machine, agents, ctx));
					const reached = await reachMachine(things, keep.value, session, machine, ctx);
					if (reached === undefined) throw cannot("the machine can't be reached");
					const { files, leftOut } = await readFolder(reached.env, path, ctx);
					const head = {
						...said,
						title: said.title.trim(),
						files: files.map(({ path, size }) => ({ path, size })),
					};
					if (!PageHead(head)) throw cannot(`a title is one line of 1 to ${TITLE_MAX} characters`);
					/** What went wrong on this side: to the hub it is a sender who went away. */
					let failed: { readonly error: unknown } | undefined;
					const upload = async function* () {
						try {
							yield Buffer.from(`${JSON.stringify(head)}\n`);
							yield* bytesOf(reached.env, files, ctx);
						} catch (error) {
							failed = { error };
							throw error;
						}
					};
					const answer = await askHub(
						at,
						{
							...(page === undefined
								? ({ method: "POST", path: pagesPath(id) } as const)
								: ({ method: "PUT", path: pagePath(id, page) } as const)),
							secret,
							upload: upload(),
							answers: PageInfo,
						},
						ctx.abortSignal,
					);
					if (failed !== undefined) throw failed.error;
					return { published: shown(taken(answer)), leftOut: [...leftOut] };
				},
				list: async (_args, ctx) => {
					const { hub: at, host: id, secret } = await hub(ctx);
					const request = { method: "GET", path: pagesPath(id), secret, answers: PageList } as const;
					return { pages: taken(await askHub(at, request, ctx.abortSignal)).pages.map(shown) };
				},
				delete: async ({ page }, ctx) => {
					if (!PageId(page)) throw noSuchPage();
					const { hub: at, host: id, secret } = await hub(ctx);
					const request = { method: "DELETE", path: pagePath(id, page), secret, answers: nothing } as const;
					return taken(await askHub(at, request, ctx.abortSignal));
				},
			};
		},
		{ admit: admitOwnWorker },
	);
}

const shown = ({ published_at, page, title, address, bytes, ...more }: PageInfo): PublishedPage => ({
	page,
	title,
	public: more.public,
	address,
	bytes,
	publishedAt: new Date(published_at).toISOString(),
});

const noSuchPage = () => cannot("this Pi has published no such page, or it was deleted since. List them to see which");

/** What the hub answered, or why it didn't, in words for an agent. */
function taken<T>(answer: HubAnswer<T>): T {
	if (answer.kind === "answer") return answer.value;
	if (answer.kind === "unreachable") throw cannot("the hub can't be reached. Try again later");
	switch (answer.status) {
		case 401:
			throw cannot("the hub doesn't know this Pi any more. Its owner connects it anew in Settings, under Gangway");
		case 404:
			throw noSuchPage();
		case 409:
			throw cannot("the name is taken or reserved: pick another");
		case 429:
			throw cannot("that was too often. Wait a minute");
		case 507:
			throw cannot(
				`the hub has no room for it: it keeps ${PAGES_MAX} pages and 2 GB of all Pis together. Its owner can delete some there`,
			);
		default:
			throw cannot(`the hub didn't take it (${answer.status})`);
	}
}

const ADMITTED: Admission<Record<string, never>> = allow({});
const NOT_ITS_WORKER: Admission<never> = deny("gangway: a session's own agents only");

/** A session's own worker alone, for as long as its agents are there. */
function admitOwnWorker(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	if (principal.kind !== "worker" || principal.session !== session) return constant(NOT_ITS_WORKER);
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? ADMITTED : NOT_ITS_WORKER));
}

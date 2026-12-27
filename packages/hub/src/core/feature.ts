// What a feature adds to the hub. `hub.ts` lists them; the core knows no feature by name.

import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import type { Who } from "@gangway/protocol";
import type { Access, Someone } from "./access.ts";
import type { Answer } from "./answer.ts";
import type { Limit } from "./attempts.ts";
import type { Route, SocketRoute, Upgrade } from "./route.ts";

export type Feature = {
	/** SQL that makes its tables, as they are now. It owns them: nobody reads another's. */
	readonly tables?: string;
	/** Its page in the web app, as `web/page.tsx` shows it. Without the right to see it, one is led to the sign-in and back. */
	readonly pages?: readonly WebPage[];
	readonly routes?: readonly Route[];
	readonly sockets?: readonly SocketRoute[];
	/** Answers at addresses below the domain. */
	readonly site?: Site;
	/** What of that needs a visit (`features/door/`). */
	readonly guarded?: GuardedPlaces;
	/** Before the first request. */
	readonly start?: () => Promise<void>;
	/** Closes what is open to someone who may no longer have it. When a sign-in ended, and now and then: one can also run out. */
	readonly recheck?: () => void;
	/** Now and then: drops what is over. */
	readonly tidy?: (now: number) => void;
	/** The hub stops. */
	readonly stop?: () => void;
};

export type WebPage = {
	readonly path: string;
	readonly access: Access;
	/** The addresses it shows in a frame, as a `Content-Security-Policy` names them. Without it, none. */
	readonly frames?: string;
	/** Leads on without showing the page, where it can. Beyond the limit the page shows. */
	readonly skip?: {
		readonly limit: Limit;
		readonly to: (ask: {
			readonly query: URLSearchParams;
			readonly headers: IncomingHttpHeaders;
		}) => Promise<Answer | undefined>;
	};
};

/** Everything at the addresses `<label>.<domain>` of one family. It streams, so it gets the request itself. */
export type Site = {
	/** Its labels start with this and `--`. The hosts' own have none (`""`). */
	readonly family: string;
	readonly request: (label: string, request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
	readonly upgrade: (label: string, upgrade: Upgrade) => void | Promise<void>;
};

/** Something at an address of its own that only some may open. */
export type Guarded = {
	/** `path`: what they ask for there, with its query. */
	readonly mayOpen: (someone: Someone, path: string) => boolean;
	/** The page to go to for someone who just came in and wants the page `to`. `by`: how the hub knows them. */
	readonly arriveAt: (to: string, by: Who["by"]) => string;
};

/** What is at `label`. Asked anew each time: what was there may be gone. */
export type GuardedPlaces = (label: string) => Guarded | undefined;

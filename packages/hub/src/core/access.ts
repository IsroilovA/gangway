// Who may use a route. A route declares it, the front door asks here, and no handler checks it again.

import type { Who } from "@gangway/protocol";

/** Whoever asks for something at an address below the domain. */
export type Someone = { readonly who: Who; readonly owner: boolean };

/** Someone signed in at the hub in this browser. The hub's own address knows nobody else. */
export type Person = Someone & {
	readonly who: Extract<Who, { by: "email" }>;
	/** The sign-in they came with, by its id. What they open ends with it. */
	readonly session: string;
};

/** What the hub's own pages know about whoever looks at them. */
export type Me = {
	readonly email: string;
	readonly owner: boolean;
	/** The pages they may see, by path. */
	readonly pages: readonly string[];
};

/** What a host is: a Pi, or a computer that Pis work on. */
export type HostKind = "pi" | "machine";

/**
 * `public`: anyone. `signed-in`: anyone who proved an email. `owner`: the owner alone. `host`: a connected Pi or machine with
 * its own secret, at a path that names it. `pi`: the same, and no machine: that is only worked on, and asks for nothing.
 */
export type Access = "public" | "signed-in" | "owner" | "host" | "pi";

/** What a handler knows about its caller, by the route's access. */
export type Granted = {
	readonly public: object;
	readonly "signed-in": { readonly person: Person };
	readonly owner: { readonly person: Person };
	readonly host: { readonly host: string };
	readonly pi: { readonly host: string };
};

/** Who a request shows itself to be: at most one of each. */
export type Caller = {
	readonly person: Person | undefined;
	readonly host: { readonly id: string; readonly kind: HostKind } | undefined;
};

export type Verdict = "allow" | "sign-in" | "forbidden";

/** Whether `caller` may use a route of `access` whose path names the host `named`, if it names one. */
export function judge(access: Access, caller: Caller, named: string | undefined): Verdict {
	switch (access) {
		case "public":
			return "allow";
		case "signed-in":
			return caller.person === undefined ? "sign-in" : "allow";
		case "owner":
			if (caller.person === undefined) return "sign-in";
			return caller.person.owner ? "allow" : "forbidden";
		case "host":
		case "pi":
			if (caller.host === undefined) return "sign-in";
			if (access === "pi" && caller.host.kind !== "pi") return "forbidden";
			return caller.host.id === named ? "allow" : "forbidden";
	}
}

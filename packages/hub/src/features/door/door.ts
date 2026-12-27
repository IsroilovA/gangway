// The door of every address below the domain that isn't for everyone: a Pi's, a private page's, a dev
// server's. The way in, each step a page load:
//
//   1. The address has no visit: it gives the browser a state cookie and sends it to the hub's `/open`.
//   2. The hub knows who they are, asks the rule, and sends them back with a ticket.
//   3. The address swaps ticket and state for a visit cookie, and goes to the page they wanted.
//
// What stands behind an address and who may open it, the features say (`Guarded`).

import type { IncomingMessage } from "node:http";
import type { Person } from "../../core/access.ts";
import { type Answer, redirect, refusal } from "../../core/answer.ts";
import { cookie, cookieIn, KEPT_SECONDS, STATE, VISIT } from "../../core/cookies.ts";
import type { Feature, Guarded, GuardedPlaces } from "../../core/feature.ts";
import { addressOf, pathAt } from "../../core/places.ts";
import { hashOf, newSecret } from "../../core/random.ts";
import { type Route, route } from "../../core/route.ts";
import { isFromOwnPage, loadsInto } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import type { SignIn } from "../sign-in/index.ts";
import { noSuchPage, oldLinkPage } from "./pages.ts";
import { Tickets } from "./tickets.ts";
import { type Visit, Visits } from "./visits.ts";

/** Someone with a visit that stands. */
export type Visitor = { readonly person: Person; readonly visit: Visit };

type Parts = {
	readonly settings: Settings;
	readonly signIn: Pick<SignIn, "standing" | "keep">;
	/** What the features have at addresses. The first that knows a label answers. */
	readonly guarded: () => readonly GuardedPlaces[];
};

const TICKET_PATH = "/__visit";
const STATE_SECONDS = 600;

export class Door {
	readonly #settings: Settings;
	readonly #visits: Visits;
	readonly #tickets = new Tickets();
	readonly #signIn: Parts["signIn"];
	readonly #guarded: Parts["guarded"];

	constructor({ settings, signIn, guarded }: Parts) {
		this.#settings = settings;
		this.#visits = new Visits(settings.secret);
		this.#signIn = signIn;
		this.#guarded = guarded;
	}

	/** Lets a request at `label` in, or answers it. `framed`: the hub shows such addresses in its frame. */
	enter(label: string, request: IncomingMessage, framed = false): Answer | Visitor {
		const origin = addressOf(this.#settings, label);
		const url = new URL(request.url ?? "/", origin);
		if (url.pathname === TICKET_PATH) return this.#redeem(label, request, url.searchParams);
		const sent = { method: request.method ?? "", headers: request.headers };
		if (!isFromOwnPage(sent, origin, framed)) return refusal(403, "wrong_page");
		const visitor = this.visitor(label, request);
		if (visitor !== undefined) return visitor;
		// 401 makes an open page of Pi's drop its sign-in and load again, which leads here.
		const into = loadsInto(sent);
		return into === "tab" || (into === "frame" && framed)
			? this.#toHub(label, pathAt(origin, request.url), request)
			: refusal(401, "no_visit");
	}

	/** Who a request at `label` comes from, if their visit stands. That a browser asks for something keeps its sign-in. */
	visitor(label: string, request: IncomingMessage): Visitor | undefined {
		const place = this.#place(label);
		const given = cookieIn(request.headers.cookie, VISIT);
		const visit = place === undefined || given === undefined ? undefined : this.#visits.at(label, given);
		const person = visit === undefined ? undefined : this.#signIn.standing(visit.session);
		if (visit === undefined || person === undefined || place?.mayOpen(person) !== true) return undefined;
		this.#signIn.keep(visit.session);
		return { person, visit };
	}

	stands({ label, session }: Visit): boolean {
		const person = this.#signIn.standing(session);
		return person !== undefined && this.#place(label)?.mayOpen(person) === true;
	}

	/** What it adds to the hub. */
	get feature(): Feature {
		return { routes: [this.#route] };
	}

	/** Step 2. Any page may lead here, as any link does: the ticket is of use only to the browser that has the state. */
	readonly #route: Route = route({
		method: "GET",
		path: "/open",
		access: "signed-in",
		framed: true,
		// Only so many tickets are kept: one person can't push out everyone else's.
		limit: { times: 120, perMs: 60_000 },
		handle: ({ person, query }) => {
			const label = query.get("at") ?? "";
			const place = this.#place(label);
			const state = query.get("state") ?? "";
			if (place?.mayOpen(person) !== true || !/^[0-9a-f]{64}$/.test(state)) return noSuchPage(this.#settings.hub);
			const address = addressOf(this.#settings, label);
			const to = pathAt(address, query.get("to"));
			const ticket = this.#tickets.give({ label, session: person.session, stateHash: state, to }, Date.now());
			return redirect(`${address}${TICKET_PATH}?${new URLSearchParams({ ticket })}`);
		},
	});

	/** Step 1. A browser that opens several tabs at once has one state for all: each gets a ticket of its own. */
	#toHub(label: string, to: string, request: IncomingMessage): Answer {
		const state = cookieIn(request.headers.cookie, STATE) || newSecret();
		const query = new URLSearchParams({ at: label, state: hashOf(state), to });
		return redirect(`${this.#settings.hub}/open?${query}`, [cookie(STATE, state, STATE_SECONDS)]);
	}

	/** Step 3. */
	#redeem(label: string, request: IncomingMessage, query: URLSearchParams): Answer {
		const place = this.#place(label);
		const state = cookieIn(request.headers.cookie, STATE);
		const secret = query.get("ticket");
		const ticket =
			place === undefined || state === undefined || secret === null
				? undefined
				: this.#tickets.use(secret, label, state, Date.now());
		if (place === undefined || ticket === undefined) return oldLinkPage(this.#settings.hub);
		const visit = this.#visits.cookieFor(ticket);
		return redirect(place.arriveAt(ticket.to), [cookie(VISIT, visit, KEPT_SECONDS)]);
	}

	#place(label: string): Guarded | undefined {
		for (const at of this.#guarded()) {
			const place = at(label);
			if (place !== undefined) return place;
		}
		return undefined;
	}
}

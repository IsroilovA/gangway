// The door of every address below the domain that isn't for everyone: a Pi's, a private page's, a dev
// server's. The way in, each step a page load:
//
//   1. The address has no visit: it gives the browser a state cookie and sends it to the hub's `/open`.
//   2. The hub knows who they are, asks the rule, and sends them back with a ticket.
//   3. The address swaps ticket and state for a visit cookie, and goes to the page they wanted.
//
// Someone with an invite link may join without an email. The hub's page asks them, and leads back to the address, which gives
// them an admission in place of steps 2 and 3.
//
// What stands behind an address and who may open it, the features say (`Guarded`).

import type { IncomingMessage } from "node:http";
import type { Who } from "@gangway/protocol";
import type { Someone } from "../../core/access.ts";
import { type Answer, redirect, refusal } from "../../core/answer.ts";
import { ADMISSION, cookie, cookieIn, noCookie, STATE, VISIT } from "../../core/cookies.ts";
import type { Feature, Guarded, GuardedPlaces } from "../../core/feature.ts";
import { addressOf, pathAt } from "../../core/places.ts";
import { hashOf, newSecret } from "../../core/random.ts";
import { type Route, route } from "../../core/route.ts";
import { isFromOwnPage, loadsInto, mayLeave } from "../../core/sender.ts";
import type { Settings } from "../../core/settings.ts";
import type { SignIn } from "../sign-in/index.ts";
import { ALONE, JOIN_PAGE, OPEN_PATH } from "./contract.ts";
import { noLongerPage, noSuchPage, oldLinkPage } from "./pages.ts";
import { Passes } from "./passes.ts";
import { Tickets } from "./tickets.ts";

/** Someone whose pass counts. */
export type Visitor = Someone & {
	/** Whether it still does, for what they asked for with it. */
	readonly stands: () => boolean;
	/** What keeps them known here. */
	readonly cookies: readonly string[];
};

type Parts = {
	readonly settings: Settings;
	readonly signIn: Pick<SignIn, "standing" | "keep" | "signOut">;
	/** What the features have at addresses. The first that knows a label answers. */
	readonly guarded: () => readonly GuardedPlaces[];
};

const TICKET_PATH = "/__visit";
const ADMIT_PATH = "/__admit";
/** In the query for the hub: they were in here without an email. */
const LEFT = "left";
const STATE_SECONDS = 600;

/** The browser with the admission `id`. Nobody's email, and so never the owner. */
const admitted = (id: string) => ({ who: { by: "admission", id } satisfies Who, owner: false });
/** One that has none yet. */
const STRANGER = admitted("");

export class Door {
	readonly #settings: Settings;
	readonly #passes: Passes;
	readonly #tickets = new Tickets();
	readonly #signIn: Parts["signIn"];
	readonly #guarded: Parts["guarded"];

	constructor({ settings, signIn, guarded }: Parts) {
		this.#settings = settings;
		this.#passes = new Passes(settings.secret);
		this.#signIn = signIn;
		this.#guarded = guarded;
	}

	/** Lets a request at `label` in, or answers it. `framed`: the hub shows such addresses in its frame. */
	enter(label: string, request: IncomingMessage, framed = false): Answer | Visitor {
		const origin = addressOf(this.#settings, label);
		const url = new URL(request.url ?? "/", origin);
		if (url.pathname === TICKET_PATH) return this.#redeem(label, request, url.searchParams);
		if (url.pathname === ADMIT_PATH) return this.#admit(label, request, url.searchParams);
		const sent = { method: request.method ?? "", headers: request.headers };
		if (!isFromOwnPage(sent, origin, framed)) return refusal(403, "wrong_page");
		const visitor = this.visitor(label, request);
		if (visitor !== undefined) return visitor;
		// 401 makes an open page of Pi's drop its sign-in and load again, which leads here.
		const into = loadsInto(sent);
		return into === "tab" || (into === "frame" && framed) ? this.toHub(label, request) : refusal(401, "no_visit");
	}

	/**
	 * Who a request at `label` comes from, if they may have `path` there. A sign-in goes before an admission. That a browser
	 * asks for something keeps either.
	 */
	visitor(label: string, request: IncomingMessage, path = request.url ?? "/"): Visitor | undefined {
		const known = (someone: () => Someone | undefined, cookies: readonly string[] = []): Visitor | undefined => {
			const standing = () => {
				const now = someone();
				return now && this.#place(label)?.mayOpen(now, path) ? now : undefined;
			};
			const now = standing();
			return now && { who: now.who, owner: now.owner, cookies, stands: () => standing() !== undefined };
		};
		const session = this.#passes.idIn(request.headers.cookie, VISIT, label);
		const person = session === undefined ? undefined : known(() => this.#signIn.standing(session));
		if (session !== undefined && person !== undefined) {
			this.#signIn.keep(session);
			return person;
		}
		const id = this.#passes.idIn(request.headers.cookie, ADMISSION, label);
		return id === undefined ? undefined : known(() => admitted(id), [this.#passes.cookieFor(ADMISSION, label, id)]);
	}

	/**
	 * Ends what this browser is known by at `label`: the whole sign-in, or the hub would let them straight back in. An
	 * admission's own end is its Pi's to say. It gives way to one that counts nowhere, by which the hub still knows that they
	 * were here: Pi's page may load itself again on its way out, and email is nothing they signed in with.
	 */
	leave(label: string, request: IncomingMessage): Answer {
		if (!mayLeave(request.headers)) return refusal(403, "wrong_page");
		const { cookie } = request.headers;
		const session = this.#passes.idIn(cookie, VISIT, label);
		const person = session === undefined ? undefined : this.#signIn.standing(session);
		if (person === undefined && this.#passes.idIn(cookie, ADMISSION, label) !== undefined)
			return redirect("/", [this.#newAdmission(label)]);
		if (person !== undefined) this.#signIn.signOut(person.session);
		return redirect(this.#settings.hub, [noCookie(VISIT), noCookie(ADMISSION)]);
	}

	#newAdmission(label: string): string {
		return this.#passes.cookieFor(ADMISSION, label, newSecret());
	}

	/** What it adds to the hub. */
	get feature(): Feature {
		return { pages: [{ path: JOIN_PAGE, access: "public" }], routes: [this.#route] };
	}

	/** Step 2. Any page may lead here, as any link does: the ticket is of use only to the browser that has the state. */
	readonly #route: Route = route({
		method: "GET",
		path: OPEN_PATH,
		access: "signed-in",
		framed: true,
		// Only so many tickets are kept: one person can't push out everyone else's.
		limit: { times: 120, perMs: 60_000 },
		handle: ({ person, query }) => {
			const { label, place, address, state, to } = this.#asked(query);
			if (!place?.mayOpen(person, to) || !/^[0-9a-f]{64}$/.test(state)) return noSuchPage(this.#settings.hub);
			const ticket = this.#tickets.give({ label, session: person.session, stateHash: state, to }, Date.now());
			return redirect(`${address}${TICKET_PATH}?${new URLSearchParams({ ticket })}`);
		},
		signedOut: ({ query }) => {
			const { place, address, state, to } = this.#asked(query);
			if (!place?.mayOpen(STRANGER, to)) return query.has(LEFT) ? noLongerPage : undefined;
			return redirect(
				query.has(ALONE)
					? `${address}${ADMIT_PATH}?${new URLSearchParams({ state, to })}`
					: `${JOIN_PAGE}?${query}`,
			);
		},
	});

	/** What `toHub` says. Any page may have said it. */
	#asked(query: URLSearchParams) {
		const label = query.get("at") ?? "";
		const address = addressOf(this.#settings, label);
		const to = pathAt(address, query.get("to"));
		return { label, place: this.#place(label), address, state: query.get("state") ?? "", to };
	}

	/** Step 1. A browser that opens several tabs at once has one state for all: each gets a ticket of its own. */
	toHub(label: string, request: IncomingMessage): Answer {
		const { cookie: given } = request.headers;
		const state = cookieIn(given, STATE) || newSecret();
		const to = pathAt(addressOf(this.#settings, label), request.url);
		const query = new URLSearchParams({ at: label, state: hashOf(state), to });
		if (this.#passes.idIn(given, ADMISSION, label) !== undefined) query.set(LEFT, "");
		return redirect(`${this.#settings.hub}${OPEN_PATH}?${query}`, [cookie(STATE, state, STATE_SECONDS)]);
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
		const visit = this.#passes.cookieFor(VISIT, label, ticket.session);
		// It takes the place of an admission, which counted no more: with one they wouldn't have come this way.
		return redirect(place.arriveAt(ticket.to, "email"), [visit, noCookie(ADMISSION)]);
	}

	/**
	 * In place of steps 2 and 3, for someone who chose to join without an email. Always a new admission: one that was there
	 * may be known to whoever had this browser before, or put it there, and would let them in with it. Only one that counts
	 * already stays.
	 */
	#admit(label: string, request: IncomingMessage, query: URLSearchParams): Answer {
		const to = pathAt(addressOf(this.#settings, label), query.get("to"));
		const place = this.#place(label);
		const state = cookieIn(request.headers.cookie, STATE);
		const chose = state !== undefined && hashOf(state) === query.get("state");
		// Another page led them here, or they waited too long: the link asks them.
		if (!chose || !place?.mayOpen(STRANGER, to) || this.visitor(label, request, "/") !== undefined)
			return redirect(to);
		return redirect(place.arriveAt(to, "admission"), [this.#newAdmission(label)]);
	}

	#place(label: string): Guarded | undefined {
		for (const at of this.#guarded()) {
			const place = at(label);
			if (place !== undefined) return place;
		}
		return undefined;
	}
}

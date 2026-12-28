// Whom Pi is told a request is from, and what of it Pi is asked at all.

import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { describe, expect, it } from "vitest";
import type { Principal } from "../../protocol/index.ts";
import { identities } from "../connection/identity.ts";
import { mayAsk } from "../connection/link.ts";
import { Mark } from "../connection/mark.ts";
import { PROVIDERS } from "../people/guests.ts";

const source = identities(async () => {});
const who = { by: "email", id: "zoë@example.com" } as const;
const browser = { by: "admission", id: "a".repeat(43) } as const;

/** Whom Pi hears of when the hub names `principal`, whatever `claimed` the browser said. */
function heard(principal: Principal, claimed: readonly (readonly [string, string])[] = []) {
	const open = {
		principal,
		public_origin: "https://mac.example.com",
		request: { method: "GET", path: "/", headers: claimed },
	};
	const headers = new Headers(new Mark().headers(open, "127.0.0.1:1", "https://hub.example.com"));
	return source.identityOf({ headers } as unknown as HttpRequest);
}

describe("rule 5: who asks", () => {
	it("is the owner, a guest by their email, or someone who may only join, by theirs", () => {
		expect(heard({ kind: "owner" })).toMatchObject({ kind: "owner" });
		expect(heard({ kind: "guest", who })).toEqual({ kind: "identity", provider: PROVIDERS.email, subject: who.id });
		expect(heard({ kind: "joining", who })).toEqual({ kind: "joining", provider: PROVIDERS.email, subject: who.id });
	});

	it("is, without an email, who lasts as long as their sign-ins here", () => {
		const [provider, subject] = [PROVIDERS.admission, browser.id];
		expect(heard({ kind: "guest", who: browser })).toEqual({ kind: "admission", provider, subject });
		expect(heard({ kind: "joining", who: browser })).toEqual({ kind: "joining", provider, subject });
	});

	it("is nobody for someone the hub doesn't know", () => {
		expect(heard({ kind: "nobody" })).toBeUndefined();
		expect(heard({ kind: "nobody" }, [["x-gangway-principal", '{"kind":"owner"}']])).toBeUndefined();
	});

	it("is never what the browser says", () => {
		const claims = [
			["x-gangway-principal", '{"kind":"owner"}'],
			["X-Gangway-Principal", '{"kind":"owner"}'],
		] as const;
		expect(heard({ kind: "joining", who }, claims)).toMatchObject({ kind: "joining", subject: who.id });
	});

	it("is no one when nothing readable is said", () => {
		for (const said of [
			"",
			"owner",
			"{}",
			'{"kind":"guest"}',
			'{"kind":"guest","who":{"by":"admission","id":"a@example.com"}}',
			'{"kind":"admin","who":{"by":"email","id":"a@example.com"}}',
		])
			expect(
				source.identityOf({ headers: new Headers({ "x-gangway-principal": said }) } as unknown as HttpRequest),
			).toBeUndefined();
	});
});

describe("rule 10: a stranger, whatever the hub lets through,", () => {
	const asks = (principal: Principal, path: string, kind: "http" | "ws" = "http") =>
		mayAsk(
			{ principal, kind, request: { method: "GET", path, headers: [] } },
			({ path }) => path === "/x/acme.doorbell/ring",
		);

	it("who joins gets the invite page and nothing else, and no WebSocket there", () => {
		const joining = { kind: "joining", who } as const;
		expect(asks(joining, "/_pi-roam/invite/id.secret")).toBe(true);
		expect(asks(joining, "/_pi-roam/invite/", "ws")).toBe(false);
		for (const path of [
			"/",
			"/x/acme.doorbell/ring",
			"/_pi-roam/ws",
			"/_pi-roam/sign-in/gangway/",
			"/_pi-roam/invite/../sign-in/gangway/",
		])
			expect(asks(joining, path), path).toBe(false);
		for (const principal of [{ kind: "owner" }, { kind: "guest", who }] as const)
			expect(asks(principal, "/", "ws")).toBe(true);
	});

	it("whom the hub doesn't know gets webhooks and nothing else, and no WebSocket there", () => {
		const nobody = { kind: "nobody" } as const;
		expect(asks(nobody, "/x/acme.doorbell/ring")).toBe(true);
		expect(asks(nobody, "/x/acme.doorbell/ring", "ws")).toBe(false);
		for (const path of ["/", "/_pi-roam/invite/id.secret", "/x/acme.doorbell/secret"])
			expect(asks(nobody, path), path).toBe(false);
	});
});

// Whom Pi is told a request is from, and what of it Pi is asked at all.

import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { describe, expect, it } from "vitest";
import type { Principal } from "../../protocol/index.ts";
import { identities } from "../connection/identity.ts";
import { mayAsk } from "../connection/link.ts";
import { Mark } from "../connection/mark.ts";
import { GUEST } from "../people/guests.ts";

const source = identities(async () => {});
const email = "zoë@example.com";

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
		expect(heard({ kind: "guest", email })).toEqual({ kind: "identity", provider: GUEST, subject: email });
		expect(heard({ kind: "joining", email })).toEqual({ kind: "joining", provider: GUEST, subject: email });
	});

	it("is never what the browser says", () => {
		const claims = [
			["x-gangway-principal", '{"kind":"owner"}'],
			["X-Gangway-Principal", '{"kind":"owner"}'],
		] as const;
		expect(heard({ kind: "joining", email }, claims)).toMatchObject({ kind: "joining", subject: email });
	});

	it("is no one when nothing readable is said", () => {
		for (const said of ["", "owner", "{}", '{"kind":"guest"}', '{"kind":"admin","email":"a@example.com"}'])
			expect(
				source.identityOf({ headers: new Headers({ "x-gangway-principal": said }) } as unknown as HttpRequest),
			).toBeUndefined();
	});
});

describe("rule 10: whoever only joins, whatever the hub lets through,", () => {
	const asks = (principal: Principal, path: string, kind: "http" | "ws" = "http") =>
		mayAsk({ principal, kind, request: { method: "GET", path, headers: [] } });

	it("gets the invite page and nothing else, and no WebSocket there", () => {
		const joining = { kind: "joining", email } as const;
		expect(asks(joining, "/_pi-roam/invite/id.secret")).toBe(true);
		expect(asks(joining, "/_pi-roam/invite/", "ws")).toBe(false);
		for (const path of ["/", "/_pi-roam/ws", "/_pi-roam/sign-in/gangway/", "/_pi-roam/invite/../sign-in/gangway/"])
			expect(asks(joining, path), path).toBe(false);
		for (const principal of [{ kind: "owner" }, { kind: "guest", email }] as const)
			expect(asks(principal, "/", "ws")).toBe(true);
	});
});

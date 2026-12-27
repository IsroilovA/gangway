// Whom Pi is told a request is from.

import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { describe, expect, it } from "vitest";
import type { Principal } from "../../protocol/index.ts";
import { identities } from "../connection/identity.ts";
import { Mark } from "../connection/mark.ts";
import { GUEST } from "../people/guest-list.ts";

const source = identities((guest) => guest === "7");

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
	it("is the owner, or a guest under the id on this Pi's list", () => {
		expect(heard({ kind: "owner" })).toMatchObject({ kind: "owner" });
		expect(heard({ kind: "guest", id: "7" })).toEqual({ kind: "identity", provider: GUEST, subject: "7" });
	});

	it("is no one, when this Pi's list doesn't have the guest the hub names", () => {
		expect(heard({ kind: "guest", id: "8" })).toBeUndefined();
	});

	it("is never what the browser says", () => {
		const claims = [
			["x-gangway-principal", '{"kind":"owner"}'],
			["X-Gangway-Principal", '{"kind":"owner"}'],
		] as const;
		expect(heard({ kind: "guest", id: "7" }, claims)).toMatchObject({ kind: "identity", subject: "7" });
		expect(heard({ kind: "guest", id: "8" }, claims)).toBeUndefined();
	});

	it("is no one when nothing readable is said", () => {
		for (const said of ["", "owner", "{}", '{"kind":"guest"}', '{"kind":"admin","id":"7"}'])
			expect(
				source.identityOf({ headers: new Headers({ "x-gangway-principal": said }) } as unknown as HttpRequest),
			).toBeUndefined();
	});
});

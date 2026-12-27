import { describe, expect, it } from "vitest";
import { hubOrigin } from "../connection/hub-api.ts";
import { signInScript } from "../connection/identity.ts";
import { GangwayConnection } from "../contract.ts";

describe("rule 11: agents get nothing here", () => {
	it("no right on the connection. What tools they have, `pages.test.ts` says", () => {
		// What Pi itself decides by, not what we wrote.
		const { info } = GangwayConnection as unknown as {
			info: { for: Record<string, string>; table: { rungs: { agents: Record<string, ReadonlySet<string>> } } };
		};
		expect(info.for).toEqual({ manage: "people" });
		for (const given of Object.values(info.table.rungs.agents)) expect(given.size).toBe(0);
	});
});

describe("a hub's address as it is typed", () => {
	it("is an origin, and https", () => {
		expect(hubOrigin(" hub.example.com ")).toBe("https://hub.example.com");
		expect(hubOrigin("https://hub.example.com/connect?code=x")).toBe("https://hub.example.com");
		expect(hubOrigin("http://hub.localhost:4600")).toBe("http://hub.localhost:4600");
	});

	it("is nothing else", () => {
		for (const typed of ["", "http://hub.example.com", "ftp://hub.example.com", "https://a:b@hub.example.com", "a b"])
			expect(hubOrigin(typed)).toBeUndefined();
	});
});

it("the script on signed-out pages does nothing until this Pi has an address at a hub", () => {
	expect(signInScript(undefined).source).toBe("");
	expect(signInScript("https://mac.example.com").source).toContain('"https://mac.example.com"');
});

// Rule 9 of section 10 of the architecture: what comes over a link is checked and bounded.

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	decodeFrame,
	encodeData,
	encodeEnd,
	GUESTS_MAX,
	GuestReport,
	inviteAt,
	isInvite,
	isPluginRoute,
	parsed,
	parseHostMessage,
	parseHubMessage,
	RequestHead,
} from "../index.ts";

const id = randomUUID();
const host = (message: object) => parseHostMessage(JSON.stringify({ version: 2, connection_id: id, ...message }));

describe("a host's control message", () => {
	it("is taken as it is meant", () => {
		const answer = { type: "response", status: 200, headers: [["a", "b"]] };
		expect(host(answer)).toEqual({ version: 2, connection_id: id, ...answer });
		expect(host({ type: "credit", bytes: 1 })?.type).toBe("credit");
		expect(host({ type: "connection_close" })?.type).toBe("connection_close");
		expect(parseHostMessage('{"version":2,"type":"ping"}')).toEqual({ version: 2, type: "ping" });
	});

	it("may have fields we don't ask for", () => {
		expect(host({ type: "credit", bytes: 1, more: true })).toBeDefined();
	});

	it.each([
		["no JSON", "{"],
		["another version", JSON.stringify({ version: 3, type: "ping" })],
		["the hub's own words", JSON.stringify({ version: 2, type: "connection_open", connection_id: id })],
		["no channel", JSON.stringify({ version: 2, type: "credit", bytes: 1 })],
	])("is refused with %s", (_what, source) => {
		expect(parseHostMessage(source)).toBeUndefined();
	});

	it.each([
		["credit for nothing", { type: "credit", bytes: 0 }],
		["credit that is no number", { type: "credit", bytes: "9" }],
		["a status that is no answer", { type: "response", status: 101, headers: [] }],
		["a header without a value", { type: "response", status: 200, headers: [["a"]] }],
		["too many headers", { type: "response", status: 200, headers: Array(257).fill(["a", "b"]) }],
		["a channel that is no id", { type: "credit", bytes: 1, connection_id: "../x" }],
	])("is refused with %s", (_what, message) => {
		expect(host(message)).toBeUndefined();
	});
});

describe("the hub's control message", () => {
	const open = {
		version: 2,
		type: "connection_open",
		connection_id: id,
		kind: "http",
		principal: { kind: "owner" },
		public_origin: "https://mac.example.com",
		request: { method: "GET", path: "/", headers: [] },
		window: 1024,
	};

	it("opens a channel for someone", () => {
		expect(parseHubMessage(JSON.stringify(open))).toEqual(open);
	});

	it("opens one for nobody it knows, and only if it says so; none for a guest it doesn't name, or someone of a kind we don't know", () => {
		const by = (principal?: object) => parseHubMessage(JSON.stringify({ ...open, principal }));
		const who = { by: "email", id: "guest@example.com" };
		const admission = { by: "admission", id: "a".repeat(43) };
		for (const kind of ["guest", "joining"])
			for (const each of [who, admission])
				expect(by({ kind, who: each })).toEqual({ ...open, principal: { kind, who: each } });
		for (const none of [
			undefined,
			{ kind: "guest" },
			{ kind: "guest", who: { by: "email", id: "" } },
			{ kind: "joining", who: { by: "email", id: "a b" } },
			{ kind: "guest", who: { by: "admission", id: who.id } },
			{ kind: "guest", who: { by: "email", id: admission.id } },
			{ kind: "guest", who: { by: "name", id: "Bob" } },
		])
			expect(by(none)).toBeUndefined();
		expect(by({ kind: "admin", who })).toBeUndefined();
		expect(by({ kind: "nobody" })).toEqual({ ...open, principal: { kind: "nobody" } });
	});

	it("says which computers there are", () => {
		const told = { version: 2, type: "machines", machines: [{ id, name: "Attic" }] };
		expect(parseHubMessage(JSON.stringify(told))).toEqual(told);
		expect(parseHubMessage(JSON.stringify({ ...told, machines: [] }))).toBeDefined();
		for (const machines of [undefined, [{ id: "x", name: "Attic" }], [{ id }], Array(101).fill({ id, name: "a" })])
			expect(parseHubMessage(JSON.stringify({ ...told, machines }))).toBeUndefined();
		expect(parseHostMessage(JSON.stringify(told))).toBeUndefined();
	});

	it("says how long ago the oldest sign-in of each began that still stands, or that they have none", () => {
		const guests = [{ email: "guest@example.com", ago: 5 }, { email: "gone@example.com" }];
		const told = { version: 2, type: "sign_ins", owner: { ago: 0 }, guests };
		const heard = (changed: object) => parseHubMessage(JSON.stringify({ ...told, ...changed }));
		expect(heard({})).toEqual(told);
		expect(heard({ owner: {}, guests: [] })).toBeDefined();
		for (const wrong of [
			{ owner: undefined },
			{ owner: { ago: -1 } },
			{ owner: { ago: "1" } },
			{ guests: undefined },
			{ guests: [{ email: "nobody", ago: 1 }] },
			{ guests: Array(GUESTS_MAX + 1).fill(guests[0]) },
		])
			expect(heard(wrong), JSON.stringify(wrong)).toBeUndefined();
	});

	it("asks only for paths at the host", () => {
		const at = (path: string) => RequestHead({ ...open.request, path });
		expect(at("/a?b=c")).toBe(true);
		for (const path of ["", "http://other/", "*", "/a b", "/a\r\nx: y", "/é"]) expect(at(path)).toBe(false);
	});
});

describe("a report of guests", () => {
	const guest = { by: "email", id: "guest@example.com" };
	it("is a list of who they are", () => {
		expect(GuestReport({ guests: [] })).toBe(true);
		expect(GuestReport({ guests: [guest, { by: "admission", id: "a".repeat(43) }] })).toBe(true);
		expect(GuestReport({ guests: Array(GUESTS_MAX).fill(guest) })).toBe(true);
	});

	it("is none when it is too long, or names someone by what is nobody", () => {
		expect(GuestReport({ guests: Array(GUESTS_MAX + 1).fill(guest) })).toBe(false);
		expect(GuestReport({})).toBe(false);
		for (const email of [
			"",
			"guest",
			"@example.com",
			"a@b",
			"a b@example.com",
			"a@example.com\u200b",
			"a@@example.com",
		])
			expect(GuestReport({ guests: [{ by: "email", id: email }] }), email).toBe(false);
		for (const id of ["", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}.`, "guest@example.com"])
			expect(GuestReport({ guests: [{ by: "admission", id }] }), id).toBe(false);
		expect(GuestReport({ guests: ["guest@example.com"] })).toBe(false);
	});
});

describe("Pi's invite page, all that someone who joins may ask for,", () => {
	it.each([
		["/_pi-roam/invite/", true],
		["/_pi-roam/invite/0199.s3cret", true],
		["/_pi-roam/invite/fonts/elanor/niphra-sans.css?v=1", true],
		["/_pi-roam/invite", false],
		["/_pi-roam/invited/", false],
		["/_p4/invite/", false],
		["/", false],
		["/_pi-roam/sign-in/gangway/", false],
		["/_pi-roam/invite/../sign-in/gangway/", false],
		["/_pi-roam/invite/..", false],
		["/_pi-roam/invite/%2e%2E/sign-in/gangway/", false],
		["/_pi-roam/invite/x/.%2e/../ws", false],
		["/_pi-roam/invite/..\\sign-in\\gangway\\", false],
		["//pi/_pi-roam/invite/", false],
		["/x/../_pi-roam/invite/", false],
		["/?/_pi-roam/invite/", false],
	])("%s: %s", (path, is) => expect(isInvite(path)).toBe(is));
});

describe("where plugins answer, and with them their webhooks,", () => {
	it.each([
		["/x/acme.doorbell/ring", true],
		["/x/acme.doorbell/ring?at=/../..", true],
		["/x/acme.doorbell/a/../ring", true],
		["/x/", true],
		["/x", false],
		["/", false],
		["/xy/acme.doorbell/ring", false],
		["/X/acme.doorbell/ring", false],
		["/%78/acme.doorbell/ring", false],
		["//x/acme.doorbell/ring", false],
		["//pi/x/acme.doorbell/ring", false],
		["/?/x/acme.doorbell/ring", false],
		["/_pi-roam/../x/acme.doorbell/ring", false],
		["/x/..", false],
		["/x/../_pi-roam/ws", false],
		["/x/%2e%2E/_pi-roam/ws", false],
		["/x/a/.%2e/../_pi-roam/ws", false],
		["/x/..\\_pi-roam\\ws", false],
		["/x\\acme.doorbell\\ring", false],
	])("%s: %s", (path, is) => expect(isPluginRoute(path)).toBe(is));
});

it("the invite page behind a choice has the link's secret where no server reads it", () => {
	expect(inviteAt("/_pi-roam/invite/0199.s3cret?utm=x")).toBe("/_pi-roam/invite/#0199.s3cret");
});

describe("a frame", () => {
	it("carries bytes and the end of its channel", () => {
		const bytes = new Uint8Array([1, 2, 3]);
		const data = decodeFrame(encodeData(id, bytes));
		expect(data).toMatchObject({ channel: id, end: false });
		expect([...(data?.payload ?? [])]).toEqual([1, 2, 3]);
		expect(decodeFrame(encodeEnd(id))).toMatchObject({ channel: id, end: true });
	});

	it("is none when too short, of another version or type", () => {
		const good = encodeData(id, new Uint8Array(1));
		expect(decodeFrame(good.subarray(0, 17))).toBeUndefined();
		expect(decodeFrame(Uint8Array.from(good, (byte, at) => (at === 0 ? 1 : byte)))).toBeUndefined();
		expect(decodeFrame(Uint8Array.from(good, (byte, at) => (at === 1 ? 2 : byte)))).toBeUndefined();
	});
});

it("a failed check says nothing about what it read", () => {
	expect(parsed("secret", RequestHead)).toBeUndefined();
});

// Flow control: neither end sends more than the other said it can take.

import { describe, expect, it } from "vitest";
import { Heartbeat, Inflow, Outflow, sendableCode, WINDOW_BYTES } from "../index.ts";

function outflow(window: number, partBytes = 100) {
	const said: (number | string)[] = [];
	const flow = new Outflow(
		{
			send: (part) => said.push(part.byteLength),
			end: () => said.push("end"),
			hold: (held) => said.push(held ? "hold" : "go on"),
		},
		{ window, partBytes },
	);
	return { flow, said };
}

describe("the sending end", () => {
	it("holds its source once the window is full, and goes on with credit", () => {
		const { flow, said } = outflow(10);
		flow.push(new Uint8Array(8));
		flow.push(new Uint8Array(8));
		expect(said).toEqual([8, 2, "hold"]);
		flow.credit(4);
		expect(said.slice(3)).toEqual([4]);
		flow.credit(4);
		expect(said.slice(4)).toEqual([2, "go on"]);
	});

	it("ends once, after all it holds", () => {
		const { flow, said } = outflow(4);
		flow.push(new Uint8Array(6));
		flow.finish();
		expect(said).toEqual([4, "hold"]);
		flow.credit(4);
		flow.credit(4);
		expect(said).toEqual([4, "hold", 2, "go on", "end"]);
	});

	it("cuts large pieces", () => {
		const { flow, said } = outflow(1000, 100);
		flow.push(new Uint8Array(250));
		expect(said).toEqual([100, 100, 50]);
	});

	it("takes no more room than the window from credit it isn't owed", () => {
		const { flow, said } = outflow(10);
		flow.credit(1_000_000);
		flow.push(new Uint8Array(50));
		expect(said).toEqual([10, "hold"]);
	});
});

describe("the receiving end", () => {
	it("notices a sender who sends more than it may", () => {
		const flow = new Inflow(WINDOW_BYTES);
		expect(flow.came(WINDOW_BYTES)).toBe(true);
		expect(flow.came(1)).toBe(false);
	});

	it("gives credit before a small window is used up", () => {
		const flow = new Inflow(1000);
		flow.came(1000);
		expect(flow.took(250)).toBe(250);
	});

	it("gives credit in large parts, for what was taken only", () => {
		const flow = new Inflow(WINDOW_BYTES);
		const quarter = WINDOW_BYTES / 4;
		flow.came(WINDOW_BYTES);
		expect(flow.took(quarter - 1)).toBe(0);
		expect(flow.took(1)).toBe(quarter);
		expect(flow.came(quarter)).toBe(true);
		expect(flow.came(1)).toBe(false);
	});
});

describe("a silent link", () => {
	it("is asked, then given up, by the wall clock", () => {
		const beat = new Heartbeat(0);
		expect([9_000, 10_000, 19_000, 20_000, 29_000, 30_000].map((now) => beat.look(now))).toEqual([
			"wait",
			"ping",
			"wait",
			"ping",
			"wait",
			"lost",
		]);
		beat.heard(30_000);
		expect(beat.look(31_000)).toBe("wait");
	});

	it("is noticed also when the clock was set back meanwhile", () => {
		const beat = new Heartbeat(3_600_000);
		expect([0, 10_000, 30_000].map((now) => beat.look(now))).toEqual(["wait", "ping", "lost"]);
	});
});

it("a close code is passed on where it may be sent", () => {
	expect([1000, 1005, 1006, 1008, 1015, 4001].map(sendableCode)).toEqual([1000, 1000, 1011, 1008, 1011, 4001]);
});

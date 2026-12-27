// Trying again what failed, on a clock of the test's own.

import { BACKGROUND_CONTEXT, constant, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { afterEach, expect, it, vi } from "vitest";
import { keepUp } from "../keep-up.ts";

afterEach(() => void vi.useRealTimers());

it("does it once, and what failed again, ever less often, until it worked", async () => {
	vi.useFakeTimers();
	const stopping = new AbortController();
	const context = withAbortSignal(stopping.signal, BACKGROUND_CONTEXT);
	const acts: string[] = [];
	const failures: unknown[] = [];
	const began = Date.now();
	const act = async (what: string) => {
		acts.push(`${what} ${(Date.now() - began) / 1000}`);
		if (acts.length < 4) throw new Error("not now");
	};
	const kept = keepUp(constant("people"), act, (error) => failures.push(error), context);
	await vi.advanceTimersByTimeAsync(600_000);
	expect(acts).toEqual(["people 0", "people 1", "people 3", "people 7"]);
	expect(failures).toHaveLength(1);
	stopping.abort();
	await kept;
});

it("does nothing while there is nothing to do", async () => {
	const stopping = new AbortController();
	const context = withAbortSignal(stopping.signal, BACKGROUND_CONTEXT);
	const kept = keepUp(
		constant(null),
		() => expect.fail("it did"),
		() => {},
		context,
	);
	await new Promise((resolve) => setTimeout(resolve, 50));
	stopping.abort();
	await kept;
});

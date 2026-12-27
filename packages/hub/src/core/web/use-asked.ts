import { useCallback, useEffect, useRef, useState } from "react";
import { ask } from "./ask.ts";
import { followChanges } from "./follow.ts";

export type Asked<T> = { readonly value: T | undefined; readonly error: unknown; readonly again: () => Promise<void> };

/** What the hub answers at `path`. `follow`: asked again whenever that may be something else. The last answer stays. */
export function useAsked<T>(path: string, follow = false): Asked<T> {
	const [value, setValue] = useState<T>();
	const [error, setError] = useState<unknown>();
	const last = useRef(0);
	const again = useCallback(async () => {
		const mine = ++last.current;
		const [answer, failure] = await ask<T>("GET", path).then(
			(answer) => [answer, undefined] as const,
			(failure: unknown) => [undefined, failure] as const,
		);
		// An older answer may come after a newer one, and nobody would ask again.
		if (mine !== last.current) return;
		if (failure === undefined) setValue(answer);
		setError(failure);
	}, [path]);
	useEffect(() => {
		void again();
		return follow ? followChanges(() => void again()) : undefined;
	}, [again, follow]);
	return { value, error, again };
}

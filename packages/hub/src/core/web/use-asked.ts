import { useCallback, useEffect, useState } from "react";
import { ask } from "./ask.ts";

export type Asked<T> = { readonly value: T | undefined; readonly error: unknown; readonly again: () => Promise<void> };

/** What the hub answers at `path`, asked again every `everyMs` while the page is looked at. The last answer stays. */
export function useAsked<T>(path: string, everyMs?: number): Asked<T> {
	const [value, setValue] = useState<T>();
	const [error, setError] = useState<unknown>();
	const again = useCallback(async () => {
		try {
			setValue(await ask<T>("GET", path));
			setError(undefined);
		} catch (failure) {
			setError(failure);
		}
	}, [path]);
	useEffect(() => {
		void again();
		if (everyMs === undefined) return;
		const look = () => {
			if (document.visibilityState === "visible") void again();
		};
		const timer = setInterval(look, everyMs);
		document.addEventListener("visibilitychange", look);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", look);
		};
	}, [again, everyMs]);
	return { value, error, again };
}

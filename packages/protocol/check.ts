// Checks for what comes from outside: a check is a type guard, so what passed it has its type.
// A field a check doesn't name is allowed and ignored: pi-env says more than we ask for.

export type Check<T> = (value: unknown) => value is T;

/** The type a check lets through. */
export type Checked<C> = C extends Check<infer T> ? T : never;

/** Every text says how long it may be: there is no unbounded one. */
export function text(rule: { readonly min?: number; readonly max: number; readonly pattern?: RegExp }): Check<string> {
	return (value): value is string =>
		typeof value === "string" &&
		value.length >= (rule.min ?? 0) &&
		value.length <= rule.max &&
		(rule.pattern?.test(value) ?? true);
}

export function whole(rule: { readonly min: number; readonly max: number }): Check<number> {
	return (value): value is number => Number.isInteger(value) && Number(value) >= rule.min && Number(value) <= rule.max;
}

export function one<const T extends string | number | boolean>(...allowed: readonly T[]): Check<T> {
	return (value): value is T => (allowed as readonly unknown[]).includes(value);
}

export function list<T>(item: Check<T>, rule: { readonly max: number }): Check<readonly T[]> {
	return (value): value is readonly T[] => Array.isArray(value) && value.length <= rule.max && value.every(item);
}

export function pair<A, B>(first: Check<A>, second: Check<B>): Check<readonly [A, B]> {
	return (value): value is readonly [A, B] =>
		Array.isArray(value) && value.length === 2 && first(value[0]) && second(value[1]);
}

export function optional<T>(check: Check<T>): Check<T | undefined> {
	return (value): value is T | undefined => value === undefined || check(value);
}

export function either<A, B>(first: Check<A>, second: Check<B>): Check<A | B> {
	return (value): value is A | B => first(value) || second(value);
}

type Fields = Readonly<Record<string, Check<unknown>>>;
type OptionalKeys<F> = { [K in keyof F]: undefined extends Checked<F[K]> ? K : never }[keyof F];
type Flat<T> = { readonly [K in keyof T]: T[K] };
type ObjectOf<F> = Flat<
	{ [K in Exclude<keyof F, OptionalKeys<F>>]: Checked<F[K]> } & { [K in OptionalKeys<F>]?: Checked<F[K]> }
>;

export function object<const F extends Fields>(fields: F): Check<ObjectOf<F>> {
	const checks = Object.entries(fields);
	return (value): value is ObjectOf<F> => {
		if (typeof value !== "object" || value === null) return false;
		const given = value as Readonly<Record<string, unknown>>;
		return checks.every(([name, check]) => check(given[name]));
	};
}

/** `source` as JSON that passes `check`. Why it isn't is not said: an error could quote a secret into a log. */
export function parsed<T>(source: string, check: Check<T>): T | undefined {
	try {
		const value: unknown = JSON.parse(source);
		return check(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

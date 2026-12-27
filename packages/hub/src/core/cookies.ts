// The hub's cookies. `__Host-` makes the browser keep each to the one address that set it: never the parent domain.

const ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";

/**
 * The longest browsers keep one. For cookies that only name something the hub keeps: that ends when the hub says so, and
 * then the cookie opens nothing.
 */
export const KEPT_SECONDS = 400 * 24 * 3600;

/** `seconds`: how long the browser keeps it. */
export const cookie = (name: string, value: string, seconds: number): string =>
	`__Host-${name}=${value}; ${ATTRIBUTES}; Max-Age=${seconds}`;

export const noCookie = (name: string): string => cookie(name, "", 0);

/** Those at an address below the domain. A dev server sets its own cookies there, and never sees or sets these. */
export const STATE = "state";
export const VISIT = "visit";
export const ADMISSION = "admission";

/** Whether `pair`, as in a `Cookie` or `Set-Cookie`, is one of these. */
export const isHubs = (pair: string): boolean =>
	[STATE, VISIT, ADMISSION].some((name) => pair.trim().toLowerCase().startsWith(`__host-${name}`));

/** The value of cookie `name` in a request's `Cookie` header. */
export function cookieIn(header: string | undefined, name: string): string | undefined {
	const start = `__Host-${name}=`;
	return header
		?.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(start))
		?.slice(start.length);
}

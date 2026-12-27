// What the sign-in page and its server share.

/** A button of the sign-in page. */
export type SignInOption = { readonly id: string; readonly label: string };

/** Why someone wasn't let in, as the page is told. The first three are our gate's, the others Better Auth's or ours. */
export type Refused =
	| "not_invited"
	| "email_not_verified"
	| "email_changed"
	| "account_not_linked"
	| "INVALID_TOKEN"
	| "EXPIRED_TOKEN"
	| "provider_silent"
	| "failed";

/** Where a sign-in ends that was refused. The page reads `error`, and goes on to `next` after another try. */
export const refusedPage = (error: Refused, next = "/"): string => `/sign-in?${new URLSearchParams({ error, next })}`;

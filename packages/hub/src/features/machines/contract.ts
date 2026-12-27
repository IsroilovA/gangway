// What the list of computers and its server share.

/** A computer in the owner's list. */
export type Computer = { readonly id: string; readonly name: string; readonly online: boolean };

/** What adds one: a command with a code in it that works once. */
export type Command = {
	readonly command: string;
	/** In milliseconds. */
	readonly until: number;
	/** This hub is only tried, so the command installs nothing: the computer is there until it is stopped. */
	readonly trying: boolean;
};

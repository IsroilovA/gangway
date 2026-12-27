// The hub's log. It names routes by their pattern and errors by their message: never an address with its query, a
// header, or anything relayed, since those hold tickets, codes and what people write.

export type Log = {
	readonly info: (line: string) => void;
	readonly failed: (what: string, error: unknown) => void;
};

export const consoleLog: Log = {
	info: (line) => console.log(line),
	failed: (what, error) => {
		const why = error instanceof Error ? error.message : "failed";
		// One line, whatever is quoted in it.
		console.error(`${what}: ${why.replace(/\s+/g, " ").slice(0, 300)}`);
	},
};

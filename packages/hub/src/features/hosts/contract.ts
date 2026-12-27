// What the hub's pages and its server share about hosts.

/** A Pi waiting for the owner's approval. */
export type Waiting = {
	/** As the Pi shows it, however it was typed: the owner compares the two. */
	readonly code: string;
	readonly name: string;
	/** The address it will get: an origin. */
	readonly address: string;
};

/** What people enter in Pi to get the plugin: this repository, whose main branch is the last release. */
export const PLUGIN = "git:github.com/isroilova/gangway";

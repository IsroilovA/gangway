// Flow control of one HTTP body on a link. Both ends start with the same window: the bytes that may be under way at
// once. The receiver gives credit for what its own reader took, and the sender sends no more than its room. So a slow
// phone holds back only its own download, and a channel costs neither end more than a window.

/** The window of each channel, each way. */
export const WINDOW_BYTES = 256 * 1024;

export type OutflowTo = {
	readonly send: (part: Uint8Array) => void;
	readonly end: () => void;
	/** Told when the source has to wait (`true`) and when it may go on. */
	readonly hold: (held: boolean) => void;
};

/** The sending side: passes on what it is given within the room it has, and holds its source back meanwhile. */
export class Outflow {
	readonly #to: OutflowTo;
	readonly #window: number;
	readonly #partBytes: number;
	readonly #waiting: Uint8Array[] = [];
	#room: number;
	#held = false;
	#finished = false;
	#ended = false;

	constructor(to: OutflowTo, sizes: { readonly window: number; readonly partBytes: number }) {
		this.#to = to;
		this.#window = sizes.window;
		this.#room = sizes.window;
		this.#partBytes = sizes.partBytes;
	}

	push(chunk: Uint8Array): void {
		this.#waiting.push(chunk);
		this.#flush();
	}

	/** The source has no more. The end goes out after all that waits. */
	finish(): void {
		this.#finished = true;
		this.#flush();
	}

	/** More than the window is never owed, so credit for bytes that were not sent gives no room. */
	credit(bytes: number): void {
		this.#room = Math.min(this.#window, this.#room + bytes);
		this.#flush();
	}

	#flush(): void {
		for (let first = this.#waiting[0]; first !== undefined && this.#room > 0; first = this.#waiting[0]) {
			const part = first.subarray(0, Math.min(this.#room, this.#partBytes));
			if (part.byteLength === first.byteLength) this.#waiting.shift();
			else this.#waiting[0] = first.subarray(part.byteLength);
			this.#room -= part.byteLength;
			this.#to.send(part);
		}
		const held = this.#waiting.length > 0;
		if (held !== this.#held) {
			this.#held = held;
			this.#to.hold(held);
		}
		if (this.#finished && !held && !this.#ended) {
			this.#ended = true;
			this.#to.end();
		}
	}
}

/** The receiving side's count: what came and was not taken yet, and the credit owed. */
export class Inflow {
	readonly #window: number;
	#open = 0;
	#owed = 0;

	constructor(window: number) {
		this.#window = window;
	}

	/** Counts what came. `false`: the sender sent more than it may. */
	came(bytes: number): boolean {
		this.#open += bytes;
		return this.#open <= this.#window;
	}

	/** Counts what the reader took, and answers the credit to give now (0: none yet): a quarter of the window or more. */
	took(bytes: number): number {
		this.#owed += bytes;
		if (this.#owed < this.#window / 4) return 0;
		const credit = this.#owed;
		this.#open -= credit;
		this.#owed = 0;
		return credit;
	}
}

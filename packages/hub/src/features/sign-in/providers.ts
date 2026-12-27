// The providers in the settings, each with an instance of Better Auth of its own, made when someone first picks it.
// Better Auth waits without a limit for a provider that accepts connections and never answers. Here that costs only the
// people who picked it, for a while, and the next try starts anew.

import type { Provider } from "../../core/settings.ts";
import type { Auth } from "./auth.ts";

const ANSWER_MS = 15_000;

export class Providers {
	readonly #make: (provider: Provider) => Auth;
	readonly #providers: ReadonlyMap<string, Provider>;
	readonly #made = new Map<string, Auth>();

	constructor(providers: readonly Provider[], make: (provider: Provider) => Auth) {
		this.#providers = new Map(providers.map((provider) => [provider.id, provider]));
		this.#make = make;
	}

	/** What the instance of provider `id` answers to `request`; or that there is none, or that it doesn't answer. */
	async answer(id: string, request: Request): Promise<Response | "unknown" | "silent"> {
		const provider = this.#providers.get(id);
		if (provider === undefined) return "unknown";
		const auth = this.#made.get(id) ?? this.#make(provider);
		this.#made.set(id, auth);
		let timer: NodeJS.Timeout | undefined;
		const silent = new Promise<"silent">((resolve) => {
			timer = setTimeout(resolve, ANSWER_MS, "silent");
		});
		const answer = await Promise.race([auth.handler(request), silent]).finally(() => clearTimeout(timer));
		if (answer === "silent" && this.#made.get(id) === auth) this.#made.delete(id);
		return answer;
	}
}

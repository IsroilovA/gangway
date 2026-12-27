// The owner's way back in: a one-time link, made on the server beside the running hub. It asks no provider.

import { openDatabase } from "../../core/database.ts";
import type { Settings } from "../../core/settings.ts";
import { createAuth } from "./auth.ts";
import { isExpected } from "./gate.ts";
import { migrate } from "./migrate.ts";

export async function makeOwnerLink(settings: Settings): Promise<string> {
	const database = openDatabase(settings.dataFolder);
	try {
		let link = "";
		const auth = createAuth({
			database: database.raw,
			hub: settings.hub,
			secret: settings.secret,
			owner: settings.owner,
			// It signs nobody else in.
			isExpected: isExpected(settings, () => false),
			onLink: (url) => {
				link = url;
			},
			onProblem: (line) => console.error(line),
		});
		await migrate(auth);
		await auth.api.signInMagicLink({
			body: { email: settings.owner, callbackURL: "/", errorCallbackURL: "/sign-in" },
			headers: new Headers(),
		});
		return link;
	} finally {
		database.close();
	}
}

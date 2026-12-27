import { getMigrations } from "better-auth/db/migration";
import type { Auth } from "./auth.ts";

/** Makes or updates Better Auth's own tables. */
export async function migrate(auth: Auth): Promise<void> {
	await (await getMigrations(auth.options)).runMigrations();
}

// What a hub does with the data it finds.

import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { Database } from "../src/core/database.ts";

it("goes on with its own data, and stops with a clear word at any other", () => {
	const raw = new DatabaseSync(":memory:");
	const database = new Database(raw);
	const hosts = "CREATE TABLE hosts (id TEXT PRIMARY KEY) STRICT";
	// Better Auth's may be there first: the owner's link can be made before the hub ever ran.
	raw.exec('CREATE TABLE "user" (id TEXT)');
	database.setUp([hosts]);
	database.run("INSERT INTO hosts VALUES ('mac')");
	database.setUp([hosts]);
	const more = "CREATE TABLE pages (id TEXT PRIMARY KEY) STRICT";
	expect(() => database.setUp([more, hosts])).toThrow("another version. Start with an empty data folder");
	database.setUp([hosts]);
	expect(database.all("SELECT * FROM hosts")).toEqual([{ id: "mac" }]);
	expect(database.all("SELECT name FROM sqlite_master WHERE name = 'pages'")).toEqual([]);
	database.close();
	// As versions left it that didn't say which they were.
	const old = new Database(new DatabaseSync(":memory:"));
	old.raw.exec("CREATE TABLE hosts (id TEXT PRIMARY KEY, kind TEXT)");
	expect(() => old.setUp([hosts])).toThrow("another version");
	old.close();
});

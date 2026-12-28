// A plugin with a route of each kind. They answer what they got, for a test to look at.

import { createHash } from "node:crypto";
import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { Http, type HttpRoute } from "@earendil-works/pi-roam/v1/server";

const probe = plugin("acme.probe");

export default defineFacet((_host, self) => {
	/** The routes that ran, each time. */
	const ran: string[] = [];
	const says: HttpRoute = async (request, ctx) => {
		ran.push(request.path);
		const hash = createHash("sha256");
		for await (const part of request.body(16 * 1024 * 1024)) hash.update(part);
		const headers = Object.fromEntries(request.headers);
		return { kind: "json", value: { hash: hash.digest("hex"), headers, isSomeone: ctx.principal !== undefined } };
	};
	self.contribute(Http, {
		routes: {
			[`POST ${probe.route("echo")}`]: { crossSite: true, handler: says },
			[`POST ${probe.route("silent")}`]: { crossSite: true, handler: () => new Promise(() => {}) },
			[`GET ${probe.route("ran")}`]: { crossSite: true, handler: async () => ({ kind: "json", value: ran }) },
			[`POST ${probe.route("private")}`]: says,
			[`POST ${probe.route("public")}`]: { public: true, handler: says },
		},
	});
});

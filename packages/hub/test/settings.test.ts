import { describe, expect, it } from "vitest";
import { readSettings } from "../src/core/settings.ts";

const GOOD = {
	HUB_URL: "https://hub.example.com",
	PI_DOMAIN: "example.com",
	HUB_SECRET: "s".repeat(32),
	OWNER_EMAIL: "Owner@Example.com",
};

const problems = (env: Readonly<Record<string, string>>): string => {
	try {
		readSettings(env);
		return "";
	} catch (error) {
		return String(error);
	}
};

describe("the settings", () => {
	it("need little, and the rest follows", () => {
		expect(readSettings(GOOD)).toEqual({
			hub: "https://hub.example.com",
			domain: "example.com",
			listen: { host: "127.0.0.1", port: 4600 },
			dataFolder: "data",
			secret: GOOD.HUB_SECRET,
			owner: "owner@example.com",
			providers: [],
			addressHeader: undefined,
		});
	});

	it("say all that is wrong at once, and never quote a secret", () => {
		const said = problems({ HUB_URL: "http://hub.example.com", HUB_SECRET: "too-short", LISTEN: "nowhere" });
		for (const name of ["HUB_URL", "HUB_SECRET", "OWNER_EMAIL", "LISTEN"]) expect(said).toContain(name);
		expect(said).not.toContain("too-short");
	});

	it.each(["http://hub.example.com", "https://localhost", "https://1.2.3.4", "https://hub.example.com/x", "hub"])(
		"take no hub at %s",
		(HUB_URL) => {
			expect(problems({ ...GOOD, HUB_URL })).toContain("HUB_URL");
		},
	);

	it("always ask where Pis are: beside the hub may be anyone's", () => {
		for (const HUB_URL of ["https://hub.example.com", "https://mine.duckdns.org"])
			expect(problems({ ...GOOD, HUB_URL, PI_DOMAIN: "" })).toContain("PI_DOMAIN is missing");
		expect(readSettings({ ...GOOD, PI_DOMAIN: "pi.example.com" }).domain).toBe("pi.example.com");
	});

	it("know Cloudflare by its address, and by nothing that is said of another", () => {
		const kindAt = (DISCOVERY_URL: string) =>
			readSettings({
				...GOOD,
				SIGN_IN: "cloudflare",
				SIGN_IN_CLOUDFLARE_CLIENT_ID: "c",
				SIGN_IN_CLOUDFLARE_CLIENT_SECRET: "s",
				SIGN_IN_CLOUDFLARE_DISCOVERY_URL: DISCOVERY_URL,
				SIGN_IN_CLOUDFLARE_TRUST_EMAIL: "true",
			}).providers[0]?.kind;
		expect(kindAt("https://team.cloudflareaccess.com/cdn-cgi/access/sso/oidc/x")).toBe("cloudflare");
		for (const other of ["team.cloudflareaccess.com.evil.example", "evilcloudflareaccess.com", "id.example.com"])
			expect(kindAt(`https://${other}/?team.cloudflareaccess.com`), other).toBe("oidc");
	});

	it("take a socket as the place to listen", () => {
		expect(readSettings({ ...GOOD, LISTEN: "/run/gangway/hub.sock" }).listen).toEqual({
			path: "/run/gangway/hub.sock",
		});
		expect(problems({ ...GOOD, LISTEN: "hub.sock" })).toContain("LISTEN");
	});

	it("name any number of providers", () => {
		const oidc = { CLIENT_ID: "c", CLIENT_SECRET: "s", DISCOVERY_URL: "https://id.example.com/.well-known/x" };
		const of = (id: string, values: object) =>
			Object.fromEntries(Object.entries(values).map(([name, value]) => [`SIGN_IN_${id}_${name}`, value]));
		const { providers } = readSettings({
			...GOOD,
			SIGN_IN: "email, google",
			...of("EMAIL", { ...oidc, LABEL: "Continue with email" }),
			...of("GOOGLE", { CLIENT_ID: "g", CLIENT_SECRET: "s" }),
		});
		expect(providers).toEqual([
			{
				id: "email",
				kind: "oidc",
				label: "Continue with email",
				clientId: "c",
				clientSecret: "s",
				discoveryUrl: oidc.DISCOVERY_URL,
			},
			{
				id: "google",
				kind: "google",
				label: "Continue with Google",
				clientId: "g",
				clientSecret: "s",
			},
		]);
		expect(problems({ ...GOOD, SIGN_IN: "email" })).toContain("SIGN_IN_EMAIL_DISCOVERY_URL");
		expect(problems({ ...GOOD, SIGN_IN: "a,a", ...of("A", oidc) })).toContain("twice");
	});
});

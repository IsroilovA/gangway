// The hub's settings, from the environment (`.env`). Read once, checked whole: a wrong one stops the start and says so.

import { type Check, Email, isThisComputer, text } from "@gangway/protocol";

/**
 * Somewhere people can prove their email. Cloudflare Access is a kind of its own: it never says that an email is verified,
 * and is believed all the same. It is known by its address, so nobody can say it of another provider.
 */
export type Provider = {
	readonly id: string;
	readonly label: string;
	readonly clientId: string;
	readonly clientSecret: string;
} & ({ readonly kind: "google" } | { readonly kind: "oidc" | "cloudflare"; readonly discoveryUrl: string });

export type Settings = {
	/** The hub's own origin. */
	readonly hub: string;
	/** Pis are at `<label>.<domain>`, with the hub's scheme and port. */
	readonly domain: string;
	/** A port, or a socket file: whoever may not open the file can't reach the hub, unlike a port. */
	readonly listen: { readonly host: string; readonly port: number } | { readonly path: string };
	readonly dataFolder: string;
	/** Signs the hub's cookies. */
	readonly secret: string;
	/** The one owner's email, in lower case. */
	readonly owner: string;
	readonly providers: readonly Provider[];
	/** The header in which the proxy in front names the visitor's address. Without one, it is the connection's. */
	readonly addressHeader: string | undefined;
};

type Environment = Readonly<Record<string, string | undefined>>;

const Id = text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]*$/ });
const Domain = text({ min: 1, max: 253, pattern: /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/ });
const HeaderName = text({ min: 1, max: 60, pattern: /^[a-z0-9-]+$/ });
const Secret = text({ min: 32, max: 1000 });
const Line = text({ min: 1, max: 2000 });

export function readSettings(env: Environment): Settings {
	const problems: string[] = [];
	const read = (name: string, check: Check<string>, what: string, otherwise?: string): string => {
		const value = env[name]?.trim() || otherwise;
		if (check(value)) return value;
		problems.push(value === undefined ? `${name} is missing: ${what}` : `${name} is not valid: ${what}`);
		return "";
	};
	const hub = origin(read("HUB_URL", isHubUrl, "the hub's address, such as https://hub.example.com"));
	const settings: Settings = {
		hub,
		domain: read(
			"PI_DOMAIN",
			Domain,
			"Pis get the addresses below it, such as example.com. All of them have to be yours",
		),
		listen: listenOf(
			read("LISTEN", isListen, "a host and port, such as 127.0.0.1:4600, or the path of a socket", "127.0.0.1:4600"),
		),
		dataFolder: read("DATA_FOLDER", Line, "a folder that stays", "data"),
		secret: read("HUB_SECRET", Secret, "at least 32 random characters, as `openssl rand -hex 32` prints"),
		owner: read("OWNER_EMAIL", Email, "your email").toLowerCase(),
		providers: (env.SIGN_IN ?? "")
			.split(",")
			.map((id) => id.trim())
			.filter((id) => id !== "")
			.flatMap((id) => {
				if (Id(id)) return [providerOf(id, read)];
				problems.push("SIGN_IN is not valid: names in lower case, separated by commas, such as email,google");
				return [];
			}),
		addressHeader:
			env.ADDRESS_HEADER === undefined || env.ADDRESS_HEADER === ""
				? undefined
				: read("ADDRESS_HEADER", HeaderName, "a header's name in lower case, such as cf-connecting-ip"),
	};
	if (new Set(settings.providers.map(({ id }) => id)).size < settings.providers.length)
		problems.push("SIGN_IN names a provider twice");
	if (problems.length > 0) throw new Error(`The settings need a change:\n- ${problems.join("\n- ")}`);
	return settings;
}

/** The provider `id`, from the settings that start with its name: `SIGN_IN_GOOGLE_CLIENT_ID`. */
function providerOf(
	id: string,
	read: (name: string, check: Check<string>, what: string, otherwise?: string) => string,
): Provider {
	const prefix = `SIGN_IN_${id.toUpperCase().replaceAll("-", "_")}`;
	const common = {
		id,
		label: read(`${prefix}_LABEL`, Line, "what its button says", `Continue with ${id === "google" ? "Google" : id}`),
		clientId: read(`${prefix}_CLIENT_ID`, Line, "from the provider"),
		clientSecret: read(`${prefix}_CLIENT_SECRET`, Line, "from the provider"),
	};
	if (id === "google") return { ...common, kind: "google" };
	const discoveryUrl = read(
		`${prefix}_DISCOVERY_URL`,
		isSafeUrl,
		"the provider's address that ends in /.well-known/openid-configuration",
	);
	return { ...common, kind: isCloudflare(discoveryUrl) ? "cloudflare" : "oidc", discoveryUrl };
}

/** Below this name there are only teams of Cloudflare Access. */
const isCloudflare = (url: string): boolean =>
	URL.canParse(url) && new URL(url).protocol === "https:" && new URL(url).hostname.endsWith(".cloudflareaccess.com");

/** Secrets cross these addresses, so they are https, but on this computer. */
function isSafeUrl(value: unknown): value is string {
	if (!Line(value) || !URL.canParse(value)) return false;
	const { protocol, hostname } = new URL(value);
	return protocol === "https:" || (protocol === "http:" && isThisComputer(hostname));
}

/** A name with a dot in it: Pis get names beside it. */
function isHubUrl(value: unknown): value is string {
	if (!isSafeUrl(value)) return false;
	const { hostname, pathname, search } = new URL(value);
	return Domain(hostname) && /[a-z]/.test(hostname) && hostname.includes(".") && pathname === "/" && search === "";
}

/** A missing address is a problem already, and gets a stand-in so that the others are still read. */
const origin = (url: string): string => (url === "" ? "https://hub.example.com" : new URL(url).origin);

const LISTEN = /^([^\s:]+|\[[0-9a-f:]+\]):(\d{1,5})$/;
const isPath = (value: string): boolean => /^\/\S+$/.test(value);
const isListen = (value: unknown): value is string =>
	typeof value === "string" && (isPath(value) || Number(LISTEN.exec(value)?.[2] ?? 65536) <= 65535);

function listenOf(value: string): Settings["listen"] {
	if (isPath(value)) return { path: value };
	const [, host = "127.0.0.1", port = "0"] = LISTEN.exec(value) ?? [];
	return { host: host.replace(/^\[|\]$/g, ""), port: Number(port) };
}

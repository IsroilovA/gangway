<div align="center">

<img alt="" src="packages/hub/src/core/web/logo.svg" width="96">

# Gangway

One address for all your [Pis](https://pi.dev/roam): sign in and open any of them, from any browser or phone.<br>
You run it yourself.

[Latest release](https://github.com/isroilova/gangway/releases/latest) · [MIT license](LICENSE)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/pis-dark.webp">
  <img alt="Left: a Pi open in a browser. Right: another Pi in the app on a phone. On both, the menu that leads to the other Pis is open." src="docs/images/pis-light.webp">
</picture>

## What you can do with it

- **Open any of your Pis from anywhere.** Chats, terminals and files, after one sign-in with your email or Google.
- **Go from one Pi to the next** in the menu at the top of each.
- **Put them on your phone** as one app on the home screen.
- **Invite people.** Send one of Pi's own invite links. They need no account, and see only what you shared.
- **Publish what an agent made,** such as a report or a small site. It gets a link that works while the Pi is off, and only you can open it unless you make
  it public.
- **Receive webhooks.** A device at home, GitHub or anything else can [call a plugin](#receive-webhooks) in your Pi.
- **Use computers that have no Pi.** One command adds a Mac or a Linux machine, and your Pis can work there.

## How it works

```mermaid
flowchart LR
  you["You, in any browser"] --> hub
  guest["Someone you invited"] --> hub
  hub(["Your hub<br>hub.example.com"])
  hub ~~~ mac & server & computer
  mac["Pi on your Mac"] -- calls out --> hub
  server["Pi on your home server"] -- calls out --> hub
  computer["Computer without a Pi"] -- calls out --> hub
```

The hub is a small server of your own. A plugin on each Pi calls out to it and keeps that connection, so you open no ports at home. The hub checks who you are and
passes your browser through, and each Pi still decides what a guest may do.

Something else may suit you better:

- [Radius](https://radius.earendil.com), if you don't want to run a server. It is built into Pi, and Earendil runs it.
- [Tailscale](https://tailscale.com), if only your own devices should reach your Pis. No hub in the middle can read along.

## Before you use it

**Whoever controls the hub controls all your Pis,** and every computer connected to it. Traffic is encrypted on the way, but the hub itself can read it, and so can
Cloudflare if you use its tunnel. Treat that server like the key to your home.

**Whoever may write to an agent can do what the agent can do,** on its computer and on every computer you added to the hub. Invite only people you would let do that.

**It is new.** So far one hub runs on a real server, behind Cloudflare, with a Mac and a Linux server connected. Everything else is tested with real Pis in Chrome.
Google's sign-in, Safari and Windows haven't been tried. [All that isn't proven yet](docs/architecture.md#13-where-it-stands).

## Try it on your computer

You need a Mac or Linux, Git, and Node 26.15.1 or newer.

```sh
git clone https://github.com/isroilova/gangway.git && cd gangway
npm install --ignore-scripts
npm run try
```

It starts a hub and two temporary Pis, and prints what to open. Your own Pi isn't touched, and Ctrl-C removes everything but Pi Roam itself: about 400 MB, kept in
your temporary folder for the next time.

## Run your own

1. Get a small server with Debian or Ubuntu, and a domain at Cloudflare with nothing else on it. A free account does.
2. Follow [Run a hub](docs/run-a-hub.md). You start two Docker containers and click through Cloudflare's dashboard.
3. On each Pi, add the plugin `git:github.com/isroilova/gangway`, and [connect it](docs/use-it.md#connect-a-pi).

[Use it](docs/use-it.md) explains the rest: your phone, guests, pages, computers and dev servers.

## Receive webhooks

A sender that can't sign in reaches a plugin in your Pi at `https://mac.example.com/x/<plugin>/<route>`. The plugin needs nothing of Gangway's, only `crossSite: true` at its route.
This is a whole one, for senders that sign what they send as GitHub does:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";

const doorbell = plugin("acme.doorbell");

export default defineFacet((_host, self) => {
	self.contribute(Http, {
		routes: {
			[`POST ${doorbell.route("ring")}`]: {
				crossSite: true,
				handler: async (request) => {
					const secret = (await readFile(join(homedir(), ".doorbell-secret"), "utf8")).trim();
					if (secret === "") throw new Error("the secret is empty");
					const parts: Uint8Array[] = [];
					for await (const part of request.body()) parts.push(part);
					const body = Buffer.concat(parts);

					const right = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
					const given = Buffer.from(request.headers.get("x-hub-signature-256") ?? "");
					if (given.length !== right.length || !timingSafeEqual(given, right)) return { kind: "error", status: 401 };

					// It is genuine: do something with `body` here.
					return { kind: "json", value: { heard: true } };
				},
			},
		},
	});
});
```

Make its secret on the Pi's computer, and give the sender the same one:

```sh
(umask 077 && openssl rand -hex 32 > ~/.doorbell-secret)
```

- **The plugin has to check a secret itself.** Without that, anyone who knows the address can call it. A device that can't sign but can send a header puts the secret there: compare that
  in the same way.
- **Send with `POST`.** A `GET` that accepts `text/html` is taken for someone opening a page, and led to the sign-in.
- **Enter the address with `https://`.** With `http://` the secret has crossed the internet readable by the time the sender is told to use https.
- **Use a Pi that is always on.** While it is off, the sender gets an error, and nothing is kept for later.

The hub takes 300 calls a minute from one internet connection, and 32 at once. All devices in a home share one. Each call may take 30 seconds.

## Help and problems

Something doesn't work, or is hard to follow? [Open an issue](https://github.com/isroilova/gangway/issues). For a security problem, please
[write privately](SECURITY.md).

To change the code, start with [Work on it](docs/contributing.md).

Gangway is a community plugin. It is unofficial, and not made or supported by Earendil.

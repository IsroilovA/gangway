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
- **Invite people.** Send one of Pi's own invite links. They sign in with their email, and see only what you shared.
- **Publish what an agent made,** such as a report or a small site. It gets a link that works while the Pi is off, and only you can open it unless you make
  it public.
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
Google's sign-in, Safari and Windows haven't been tried. [All that isn't proven yet](docs/plan.md#13-where-it-stands).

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

## Help and problems

Something doesn't work, or is hard to follow? [Open an issue](https://github.com/isroilova/gangway/issues). For a security problem, please
[write privately](SECURITY.md).

To change the code, start with [Work on it](docs/contributing.md).

Gangway is a community plugin. It is unofficial, and not made or supported by Earendil.

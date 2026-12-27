<img alt="" src="packages/hub/src/core/web/icon.svg" width="64">

# Gangway

One address where you sign in and reach all your Pis, from any browser or phone. You run it yourself.

- **The hub** is a small server with your domain. It signs you in and passes traffic to your Pis.
- **The plugin** goes on each Pi and connects it to the hub. The Pi opens no ports.

> **Whoever controls the hub controls every Pi and every computer connected to it.** Traffic is encrypted to the hub and from it, but the hub can read it.
> Keep that server like the key to your home: few people, few programs, updates.

It is new. [What isn't proven yet](docs/plan.md#13-where-it-stands).

## Try it on your computer

```sh
npm install --ignore-scripts
npm run try
```

This starts a hub and two temporary Pis, and prints what to open. Ctrl-C removes them. The first time it downloads Pi Roam, about 400 MB, and keeps it in the
temporary folder.

## Put a hub online

You need a small server with Debian or Ubuntu, and a domain at Cloudflare **without other websites on it**: browsers treat all its addresses as related. A free
Cloudflare account does. The server opens no ports for the hub: a tunnel calls out to Cloudflare.

**Keep your Pis off this server,** or give them a user without `sudo` that isn't in the `docker` group. An agent with either could take over the hub, and with it all your Pis
and computers.

1. **The server.** As root:

   ```sh
   apt update && apt install -y curl && curl -fsSL https://get.docker.com | sh
   umask 077 && mkdir -p /opt/gangway && cd /opt/gangway
   from=https://raw.githubusercontent.com/isroilova/gangway/main
   curl -fsSL "$from/compose.yaml" -o compose.yaml && curl -fsSL "$from/.env.example" -o .env
   ```

   All commands below are run there, as root.

2. **A way to sign in,** at Cloudflare or Google: [see below](#ways-to-sign-in).

3. **The tunnel.** In Cloudflare's dashboard: **Networking → Tunnels → Create a tunnel**. It shows a command to install it. Don't run that, but copy the long token in it.

4. **The settings.** Fill in `.env`: your addresses, your email, a secret, the token, and what step 2 gave you. Then start it:

   ```sh
   docker compose up -d --wait
   ```

   It says when the hub works. If it doesn't, `docker compose logs` says why.

5. **The addresses.** Open the tunnel in the dashboard, then **Routes → Add route → Published application**: subdomain `*`, your domain, and the service URL
   `unix:/run/gangway/hub.sock`. If **DNS → Records** has no `*` afterwards, add it: type CNAME, name `*`, target `<the tunnel's ID>.cfargotunnel.com`, proxied.
   Don't put Cloudflare Access in front of these addresses: Pis couldn't connect.

6. Open `https://hub.example.com` and sign in.

It starts again by itself, also after the server restarts.

**A proxy of your own instead of the tunnel?** `.env` says which lines to change. It needs https and WebSockets, and has to keep the `Host` header. Then keep Pis and other users
off this server: while the hub restarts, any program there could take its place.

**Can't sign in?** This prints a link that lets you in once:

```sh
docker compose exec hub node src/owner-link.ts
```

**Lost a device?** At the hub, press your email, then **Sign out everywhere**.

### Ways to sign in

Google, and any OpenID Connect provider that says an email is verified. You can have several: the same verified email is the same person at each. Their callback address is
`https://hub.example.com/api/auth/callback/<name>`, with the name from `SIGN_IN`.

- **Cloudflare, with a code by email.** In **Zero Trust → Integrations → Identity providers**, add *One-time PIN*. Then, in **Access controls → Applications**, add a SaaS
  application with OIDC, PKCE, and a policy that allows the login method One-time PIN. Its *Configuration endpoint* is the `DISCOVERY_URL`. Cloudflare doesn't
  say whether an email is verified, and the hub believes it anyway. So **allow only login methods that prove the email**: the PIN, and Google if you like. To
  check, open the sign-in in a private window: Cloudflare may offer only the code, and Google if you added it. Do that again when you add a method to Zero
  Trust for something else. Everyone who signs in takes one of the free plan's 50 seats, strangers too, and once they are gone nobody new gets in. So turn on
  **Zero Trust → Settings → Admin controls → Remove inactive users from seats**.
- **Google.** In the Google Cloud console, make an OAuth client of the type *Web application*. Only `gmail.com` addresses and those of companies on Google Workspace work.
  Then press **Publish app** under **Google Auth Platform → Audience**: until then only the test users you list there can sign in.

### Update, and go back

[Back up](#back-up-and-restore) first, then:

```sh
docker compose pull && docker compose up -d --wait
```

**To go back,** set `HUB_VERSION` in `.env` to the version before, and [restore the backup](#back-up-and-restore) you made with it. It can't always read what a newer one
stored.

When the release notes say that `compose.yaml` changed, get that file again before you update:

```sh
curl -fsSL https://raw.githubusercontent.com/isroilova/gangway/main/compose.yaml -o compose.yaml
```

### Back up and restore

The hub is away for a few seconds:

```sh
docker compose stop hub
docker compose cp hub:/data/. - > data.tar
docker compose start hub
```

Keep `data.tar` and `.env` somewhere else, and safe: together they open everything.

To restore them, also on a new server after step 1. **The first command deletes what the hub has now:**

```sh
docker compose down --volumes
docker compose create hub
docker compose cp - hub:/data < data.tar
docker compose up -d --wait
```

Pis, computers, pages and sign-ins that you had removed since are back. Press **Sign out everywhere** and remove the rest again.

## Connect a Pi

1. On the Pi, open **Plugins → Add plugin** and enter `git:github.com/isroilova/gangway`. That computer needs Git and npm.
2. Open **Settings → Global → Gangway** and enter the hub's address.
3. Approve the code at the hub.

The menu with the Pi's name, in its title bar, leads to your other Pis.

## Put it on your phone

Open your hub in the phone's browser and add it to the home screen: **Share → Add to Home Screen** on an iPhone, **Install app** in Chrome. It is one app for all your Pis. The
menu in a Pi's title bar goes from one to the other, and the app opens where you left it.

Notifications don't work in there. For those, open a Pi at its own address, such as `https://mac.example.com`, and add that to the home screen.

## Let others in

Open **Share** of a session, a project or all of Pi, press **Create link**, and send it. Whoever opens it signs in at your hub with their email, types their name, and is in.

- **Whoever has the link can use it.** By itself anyone can for a day, as often as they like: under **Options** set **Uses** to **One use** for one person.
- **Whoever may talk to an agent can do what that agent can do, on its computer and on every computer at your hub.**
- **Settings → Global → Gangway → People** lists everyone who came in, by name and email, and removes them. **A link that still works lets them in again:** revoke it
  in **Share**.
- If the Pi is signed in to Radius with remote access on, its links lead to Radius and not to your hub.

## Publish a page

Ask an agent to publish a report, a small site or any folder with an `index.html`. You get a link that also works while the Pi is off.

- Pages are private: only you can open them. Ask for a **public** page, and anyone with the link can.
- **Pages** at the hub lists them, makes them public or private, and deletes them. They stay when their Pi is removed.
- **Agents can list and delete all pages of their Pi.** Where guests may write to an agent, switch that off: **Settings → Agent tools → Published pages**.
- Up to 50 MB for a file, 90 MB and 1000 files for a page, 200 pages and 2 GB together.

## Work on a computer without a Pi

At the hub, open **Computers → Add a computer** and paste the command into a terminal on that computer, a Mac or Linux, as the user your Pis should work as. In
Pi, choose the computer as the place for a new project.

- **Whoever controls the hub, all your Pis and the agents of every session can then do all that this user can.** So can whoever writes to those agents, and an **Editor** of
  any place in Pi. A place's settings can switch the computer off there.
- The command installs Pi's own `pi-env` in `~/.gangway/pi-env`. It starts with the computer and opens no ports. One that is at Radius stays there too.
- Run a new command on the same computer to update it.
- Removing the computer at the hub leaves pi-env installed. To uninstall it:
  `~/.gangway/pi-env/bin/pi-env uninstall --state ~/.gangway/pi-env`

**Dev servers.** Ask an agent to forward a port, or do it under **Settings → Agent tools → Port forwards**. Only you can open its address. If the Pi is signed in to
Radius with remote access on, Radius forwards the ports of the Pi's own computer.

**Computer use.** Add the plugin [pi-roam-computer-use](https://github.com/badlogic/pi-roam-computer-use). On a Mac, someone has to turn on *Accessibility* and *Screen & System
Audio Recording* once, in **System Settings → Privacy & Security**: for **Pi Roam** if that Mac has the app, else for **pi-env**.

## Work on it

```sh
npm run check      # types, lint, and Pi's own check of the plugin
npm test
npm run test:pi    # with real temporary Pis and Chrome, three minutes. Needs openssl and internet. CHROMIUM_BIN names another browser
```

Read [`AGENTS.md`](AGENTS.md) and [the plan](docs/plan.md) first. Work goes to `dev`.

## Release it

For whoever owns the repository. What comes to `main` is published: Pis take the plugin from there, and GitHub Actions makes the hub's image and a release.

```sh
npm version 0.2.0 --no-git-tag-version    # on dev. Then commit and push it, and wait until its check has passed
git push origin dev:main
```

If the run fails halfway, run it again. Without a new version nothing is made, but Pis get the plugin all the same.

**Once, for a new repository:**

1. In a fork, first put your own name in the places that `git grep isroilova/gangway` finds, in lower case. Push `main` first, so that it is the default branch: Pis take that one. This
   publishes the first version. Then push `dev`.
2. After the first release, make the package `gangway` public, in its settings on GitHub. It starts private.
3. **Settings → Rules → Rulesets**, a branch ruleset for `main`, with nobody on its bypass list: **Restrict deletions**, **Block force pushes**, and **Require status checks
   to pass** with the check `check`. Leave **Require a pull request** off, which would refuse the push. Also **Require linear history**, which would refuse the merges on `dev`.
4. Turn on Dependabot alerts, or nobody tells you when a dependency gets a security hole.

**Whoever can push to `main` controls every hub and Pi that updates from it.** Give that to few people, with two-factor sign-in.

## License

[MIT](LICENSE)

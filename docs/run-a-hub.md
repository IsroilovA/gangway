# Run a hub

From an empty server to your first sign-in. Afterwards: [updating](#update), [backups](#back-up-and-restore), and what to do when you
[can't sign in](#you-cant-sign-in) or [lost a device](#you-lost-a-device).

In this guide your domain is `example.com` and your hub `hub.example.com`. Put in your own.

## What you need

- **A small server** with Debian or Ubuntu that you can log in to as root. It needs no open ports for the hub: a tunnel calls out to Cloudflare.
- **A domain at Cloudflare, with no other websites on it.** Browsers treat all addresses of a domain as related. A free account does, and
  [Cloudflare explains](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/) how to add a domain.

Whoever controls this server controls all your Pis. So let few people on it, run little else there, and install its updates.

**Keep your Pis off it,** or give them a user without `sudo` that isn't in the `docker` group. An agent with either could take over the hub, and with it all
your Pis and computers.

## Set it up

### 1. Prepare the server

As root (`sudo -i` if you logged in as someone else):

```sh
apt update && apt install -y curl && curl -fsSL https://get.docker.com | sh
umask 077 && mkdir -p /opt/gangway && cd /opt/gangway
from=https://raw.githubusercontent.com/isroilova/gangway/main
curl -fsSL "$from/compose.yaml" -o compose.yaml && curl -fsSL "$from/.env.example" -o .env
```

This installs Docker and gets two files: `compose.yaml` says what runs, and `.env` will hold your settings. Run every later command there too: as root, in
`/opt/gangway`.

### 2. Choose how you sign in

With [a code by email](#a-code-by-email-from-cloudflare), [Google](#google), or both. Each gives you values for step 4. Keep them at hand: some are shown only once.

### 3. Make a tunnel

In [Cloudflare's dashboard](https://dash.cloudflare.com), open **Networking → Tunnels** and create a tunnel, with any name. It shows a command to install it. Don't run
that: copy only the long token in it.

### 4. Fill in the settings

Open `.env`, with `nano .env` for example:

| Setting | What goes in |
| --- | --- |
| `HUB_URL` | `https://hub.example.com` |
| `PI_DOMAIN` | `example.com`. Your Pis get addresses such as `mac.example.com` |
| `OWNER_EMAIL` | The email you will sign in with. Only this one can connect Pis |
| `HUB_SECRET` | What `openssl rand -hex 32` prints |
| `TUNNEL_TOKEN` | The token from step 3 |
| `SIGN_IN` | `email`, `google`, or `email,google` |
| `SIGN_IN_…` | What step 2 gave you |

Keep the hub's name one level below the domain, as here. Cloudflare's free certificate covers no more.

### 5. Start it

```sh
docker compose up -d --wait
```

It returns when the hub works. If it doesn't, `docker compose logs` says why. From now on it starts by itself, also after the server restarts.

### 6. Lead your addresses to it

Open the tunnel in the dashboard again, then **Routes → Add route → Published application**:

- **Subdomain:** `*`
- **Domain:** yours
- **Service URL:** `unix:/run/gangway/hub.sock`

Then look at your domain's **DNS → Records**. If there is no `*`, add it: type CNAME, name `*`, target `<the tunnel's ID>.cfargotunnel.com`, proxied.

Then open **SSL/TLS → Edge Certificates** and turn on **Always Use HTTPS**.

Don't put Cloudflare Access in front of these addresses. Your Pis couldn't connect.

### 7. Sign in

Open `https://hub.example.com`. Next, [connect a Pi](use-it.md#connect-a-pi).

## Ways to sign in

The same email is the same person, whichever way they choose. Each way asks for a **callback address**, which ends in its name in `SIGN_IN`.

### A code by email, from Cloudflare

All of it is under **Zero Trust** in Cloudflare's dashboard. The first time, it asks for a team name and a plan. The free one does, but asks for a way to pay too.

1. **Integrations → Identity providers:** add **One-time PIN**.
2. **Access controls → Applications:** create a new application of the type **SaaS application**, with any name, and choose **OIDC**.
   - **Scopes:** `openid`, `email` and `profile`.
   - **Redirect URL:** `https://hub.example.com/api/auth/callback/email`
   - Turn on **PKCE**.
3. Copy three values from there for `.env`:
   - the client ID to `SIGN_IN_EMAIL_CLIENT_ID`
   - the client secret to `SIGN_IN_EMAIL_CLIENT_SECRET`
   - the **Configuration endpoint** to `SIGN_IN_EMAIL_DISCOVERY_URL`
4. Give the application a policy with the action **Allow**, and under **Include** the selector **Login Methods** with **One-time PIN**. It lets in anyone with an email. That is
   right: the hub and your Pis decide what they may open.
5. As the identity providers for this application, choose **One-time PIN** alone, and Google if you like. Then press **Create**.
6. **Settings → Admin controls:** turn on **Remove inactive users from seats**. Everyone who signs in takes one of the free plan's 50 seats, strangers too. When none is left, nobody new gets
   in.

**Allow only ways that prove the email.** Cloudflare doesn't say whether an email is verified, and the hub believes it anyway. So with a wrong one, someone could sign in as you.
Once your hub runs, open the sign-in in a private window: Cloudflare may offer only the code, and Google if you added it. Look again whenever you add an identity
provider to Zero Trust for something else.

### Google

In the [Google Cloud console](https://console.cloud.google.com), under **Google Auth Platform**. The first time, it asks about your app: any name does, and the audience is
**External**.

1. **Clients:** create one of the type **Web application**, with the redirect URI `https://hub.example.com/api/auth/callback/google`.
2. Copy its ID and secret to `SIGN_IN_GOOGLE_CLIENT_ID` and `SIGN_IN_GOOGLE_CLIENT_SECRET`.
3. **Audience:** press **Publish app**. Until then only the test users you list there can sign in.

Only `gmail.com` addresses and those of companies on Google Workspace work. Others need the code by email.

### Another provider

Any OpenID Connect provider does, if it says that an email is verified. Choose a name for it, such as `work`, add that to `SIGN_IN`, and give it the four settings that
`email` has: `SIGN_IN_WORK_LABEL`, `SIGN_IN_WORK_DISCOVERY_URL`, `SIGN_IN_WORK_CLIENT_ID`, `SIGN_IN_WORK_CLIENT_SECRET`. The callback address is
`https://hub.example.com/api/auth/callback/work`.

After a change in `.env`, run `docker compose up -d --wait` again.

## You can't sign in

This prints a link that lets you in once:

```sh
docker compose exec hub node src/owner-link.ts
```

## You lost a device

At the hub, press your email at the bottom, then **Sign out everywhere**. It gets no more notifications of your Pis either. If the device ran a Pi, or was one of your computers at the hub, remove it from the list there
too.

## Update

[The release notes](https://github.com/isroilova/gangway/releases) begin with what changed: the hub, the plugin or both. You update the plugin in each Pi, under **Plugins**.
When it is both, a Pi may be offline at the hub until both have the new version. Its settings then say so. A Pi you updated before the hub comes back within five minutes.

For the hub, [back up](#back-up-and-restore) first, then:

```sh
docker compose pull && docker compose up -d --wait
```

When the notes say that `compose.yaml` changed, get it again before that. Changes you made in it are lost:

```sh
curl -fsSL https://raw.githubusercontent.com/isroilova/gangway/main/compose.yaml -o compose.yaml
```

**A version may keep its data in another way.** Then the hub doesn't start, and `docker compose logs hub` says that the data is of another version. Nothing is carried over: this
deletes what it has, and you connect your Pis and computers again:

```sh
docker compose down --volumes && docker compose up -d --wait
```

In each Pi, press **Disconnect** first. On each computer, run the new command from the hub.

**To go back,** set `HUB_VERSION` in `.env` to the version before, and [restore](#back-up-and-restore) the backup you made with it.

## Back up and restore

The hub is away for a few seconds:

```sh
docker compose stop hub
docker compose cp hub:/data/. - > data.tar
docker compose start hub
```

Keep `data.tar` and `.env` somewhere else, and safe. Together they open everything.

**To restore,** with the version that made the backup, put both files in `/opt/gangway`; on a new server, do [step 1](#1-prepare-the-server) first. **The first command deletes what the hub has now:**

```sh
docker compose down --volumes
docker compose create hub
docker compose cp - hub:/data < data.tar
docker compose up -d --wait
```

What you had removed since the backup is back too: Pis, computers, pages, sign-ins. Press **Sign out everywhere**, and remove the rest again.

## A proxy of your own instead of the tunnel

`.env` says which lines to change. The hub then listens at `127.0.0.1:4600`. Your proxy needs https and WebSockets for `hub.example.com` and `*.example.com`, and has to
keep the `Host` header.

Then keep Pis and other users off this server altogether. While the hub restarts, any program there could take its place.

# Proof: the Pi's side

**A plugin can sign a relayed visitor in to Pi as the owner, on a normal page and without a second login. People who come by Pi's invite links are known to it by the
email the hub names, sign in as themselves, and are out within a tenth of a second when removed.** Tried with Pi Roam 1.12.0 on macOS, on two temporary Pis behind a small proxy in the hub's place. What we do about it is
in [the architecture](../architecture.md), section 7.

## Signing in without a second login

All from `@earendil-works/pi-roam`:

| Part | From | Does |
|---|---|---|
| `Http`, `relays: [{ name, verify }]` | `/v1/server` | `verify` checks the secret and answers `{ origin }`. Asked only for requests on loopback that carry a forwarded header, so `x-forwarded-host` must be set |
| `RelayedIdentities` | `/v1/server/sign-in` | `identityOf(request)` answers `{ kind: "owner" \| "identity" \| "admission" \| "joining", provider, subject }`. `route` names the sign-in route, `leave` where a signed-out page goes |
| `SignInProviders` | `/v1/server/sign-in` | A title for each provider, with `routes: {}`. One for the owner, two for guests: with and without an email |
| `PageHeadScripts`, `when: "signedOut"` | `/v1/server` | Sends a signed-out page to the route |

- **Links to a page inside Pi survive.** The route takes `#route=<path and query>` and opens it after signing in.
- **The head script isn't needed on the way in:** the hub leads straight to the route. It is for later, when a sign-in was removed or the browser's storage cleared.
- **Another person in the same browser works.** Pi refuses the stored token of the first (401), and the page drops it and signs in anew. Nobody sees the other's page.
- **Sign out** goes to `leave`. With `leave: "/"` the page would sign straight back in, so it is an address of the hub's (`/__leave`).
- A guard "try only once per tab" leaves people on Pi's "Signed out" page the second time. So the script may try a few times in a short while.
- **The browser asks for `/manifest.webmanifest` and the icons without cookies.** The hub must serve them without a visit. They are in the package, in `src/web/public`.

## Webhooks

`self.registry(Http).value.route(method, path)` (`/v1/server`) is the router Pi itself uses: the route with `public` and `crossSite`, `"bad_path"`, or `undefined`. It takes the path as
`new URL` reads it, without its query, and changes when a plugin comes or goes. A route marked `crossSite` runs without a principal, whoever is signed in and whatever `Origin` says.

## Going around the hub gets nothing

| Request at the Pi's local port | Answer |
|---|---|
| The sign-in route, plain, or with "I am the owner" headers | 403 |
| The same with a wrong secret, or the right one without `x-forwarded-host` | 403 |
| The right secret and `x-forwarded-host`, as the plugin sends them | 200 |
| The same with another Pi's `Origin`, or `Sec-Fetch-Site: same-site` | 403, from Pi itself |
| A WebSocket with a good token and another Pi's `Origin` | 403, from Pi itself |

This doesn't replace the hub's own `Origin` check.

A token someone got through the hub also works at the local port for as long as it lives: Pi ties tokens to an identity only on relayed requests. Removing the person ends it.

## People who come by an invite link

| Part | From | Does |
|---|---|---|
| `PublicAddresses`, `{ kind: "relay", base, joinUrl }` | `/v1/server` | Pi's links are `<joinUrl>/<id>.<secret>`, wherever they are made. `base` is where a copied address of a page starts |
| `RelayedIdentity` of kind `joining` | `/v1/server/sign-in` | Someone who may only use a link. Pi's sign-in route refuses them. A link makes them a person with this identity |
| `RelayedIdentity` of kind `admission` | `/v1/server/sign-in` | A guest without an email. Pi signs them in again, as when the page lost its token, only while one of their sign-ins lives |
| `SignIns.rows.ofProvider`, through `self.liveQuery` | `/v1/server/sign-in` | Live: the sign-ins of all admissions. They end with signing out, **End sign-ins** and being removed |
| `SignIns.rows.ofProvider.page`, `SignIns.revoke` | `/v1/server/sign-in` | A sign-in knows when it was made, by this Pi's clock. Revoked, its token is worth nothing at once and its open links close |
| `RelayedIdentitySource.joined` | `/v1/server/sign-in` | Told once a link was used by one who joins, before the page hears of it. Pi waits for as long as it takes |
| `SignInFlow.identities.ofProvider`, through `self.liveQuery` | `/v1/server/sign-in` | Subject → person. Ours is the email |
| `RolePersons`, `{ workspace: PI_WORKSPACE }` | `/v1/server` | Live: everyone with a role anywhere, owners included |
| `AllPeople.removePerson` | `/v1` | An owner's, from the page. All of a person goes in one write, and their pages are out within a tenth of a second |

- **All of the invite page is below `/_pi-roam/invite/`:** the page, its styles and fonts, and its `POST`. It is sent with `Referrer-Policy: no-referrer`, and takes the secret
  out of the address at once.
- **Pi's route after a sign-in opens nothing below `/_`** (`#route=`), so the hub leads to the invite page itself.
- **The page also takes the secret after a `#`.** Its own address is the bare one then.
- **Pi's Sign out asks nothing,** and after it the page may load itself again before it gets to `leave`. A plugin can't add a question there, only a row in the person's profile
  (`profileRow`, `/v1/web/preferences`).
- **An identity stays when its person is removed.** So who is in is judged by `RolePersons`, and the next link makes them someone new.
- **Only the last role removed**, a page stays open and signed in, to an empty Pi. Pi refuses only a *new* sign-in without a role. So the hub ends their visit.
- **Pi's window makes links that anyone can use for a day,** unless someone changes that under **Options**. By an agent's tool or `Workspace.invite` it is once, in seven days.
- `PublicAddresses` takes one entry of each kind: the first in the order of the plugins' folders, where `gangway` is before `radius`. The other isn't told. So we leave the
  place to Radius while that carries this computer's ports, which is while it has remote access on.
- The provider's title shows in "Signed in with …" only if the page facet contributes `messages.translations` to `Translations`.

## In Pi's pages

- **A title bar item on every page:** `pageHold(self, Switcher)` (`/v1/web`) with `TitleBarItem` (`/v1/web/chrome`). For guests too, and at the local address. Not on
  signed-out and no-access pages, where no plugin runs. At 390 px it takes room from the title, so keep it small.
- **From one Pi to another in the same tab** works without a frame or a login, and Back returns.
- Applying the plugin reloads every open page.

## In a frame

- **Pi forbids every frame** (`X-Frame-Options: DENY`) unless `verify` also answers `framer`, the origin that may. That one also gets into the policies of Pi's own frames, the
  widgets and file previews, whose browser checks every page around them.
- **The page's bridge** (`plugins/host-bridge/spec`) starts by itself in a frame of another origin: `hello`, and after the host's own `hello` a `route` for each move. The host's has to
  bring all values. A title bar of height 0 is Pi's usual one.
- **In a frame Pi offers no sign-out and no way Home in its title bar:** it leaves both to its host. Our switcher's entry for the Pi one is at leads Home.
- **A page without a sign-in says `hello` too,** always with the theme "system".
- Pi's service worker leaves framed pages alone.
- `allow` has to name features for `*`: for the frame's first address only, they would be gone at the next Pi.

## Not proven

- Browsers other than Chromium, phones, the Mac app. Radius beside our plugin.
- Whether these parts stay. They are in Pi's `v1` contracts, but Pi Roam is in alpha.

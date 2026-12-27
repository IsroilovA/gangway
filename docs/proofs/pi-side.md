# Proof: the Pi's side

**A plugin can sign a relayed visitor in to Pi as the owner, on a normal page and without a second login. People it adds show in Share, get a role, sign in as themselves,
and are out within a tenth of a second when removed.** Tried with Pi Roam 1.12.0 on macOS, on two temporary Pis behind a small proxy in the hub's place. What we do about it is
in [the plan](../plan.md), section 7.

## Signing in without a second login

All from `@earendil-works/pi-roam`:

| Part | From | Does |
|---|---|---|
| `Http`, `relays: [{ name, verify }]` | `/v1/server` | `verify` checks the secret and answers `{ origin }`. Asked only for requests on loopback that carry a forwarded header, so `x-forwarded-host` must be set |
| `RelayedIdentities` | `/v1/server/sign-in` | `identityOf(request)` answers `{ kind: "owner" \| "identity", provider, subject }`. `route` names the sign-in route, `leave` where a signed-out page goes |
| `SignInProviders` | `/v1/server/sign-in` | A title for each provider, with `routes: {}`. One for the owner, one for guests |
| `PageHeadScripts`, `when: "signedOut"` | `/v1/server` | Sends a signed-out page to the route |

- **Links to a page inside Pi survive.** The route takes `#route=<path and query>` and opens it after signing in.
- **The head script isn't needed on the way in:** the hub leads straight to the route. It is for later, when a sign-in was removed or the browser's storage cleared.
- **Another person in the same browser works.** Pi refuses the stored token of the first (401), and the page drops it and signs in anew. Nobody sees the other's page.
- **Sign out** goes to `leave`. With `leave: "/"` the page would sign straight back in, so it is an address of the hub's (`/__leave`).
- A guard "try only once per tab" leaves people on Pi's "Signed out" page the second time. So the script may try a few times in a short while.
- **The browser asks for `/manifest.webmanifest` and the icons without cookies.** The hub must serve them without a visit. They are in the package, in `src/web/public`.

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

## People from the plugin

`SignInFlow.syncPeople({ source: { plugin, provider, scope }, members: [{ subject, name }] }, ctx)`. It issues no sign-in and gives no role. Before someone has a role, Pi
says "You don't have access to this Pi" (403).

- **Removed** (`syncPeople` without them), their WebSockets close within milliseconds, and their pages say that they have no access. Put back under the same id they are a new
  person: roles don't return.
- **Only the role removed**, their page stays open and signed in, to an empty Pi. Pi refuses only a *new* sign-in without a role. So the hub ends their visit.
- **`syncPeople` removes only people it made itself.** Someone who came in by an invite link under a hub identity stays. So:
  1. `identityOf` answers `undefined` for a subject that isn't on the plugin's own list.
  2. After the sync, `SignInFlow.revokeIdentity({ provider, subject })` for each one taken off. It closes their pages too.
  3. The report to the hub is made from the list, not only from identities.
- A synced person can't be made an owner: "This person is managed by a plugin."
- Someone may rename themselves, but the next sync puts our name back.
- The provider's title shows in "Signed in with …" only if the page facet contributes `messages.translations` to `Translations`.

**Who has a role:** `self.get(RolePersons, { workspace: PI_WORKSPACE }).persons` is live: the ids of everyone with a role anywhere, owners included.
`SignInFlow.identities.ofProvider` through `self.liveQuery` gives subject → person.

**Nothing may be reported before the list is read.** An empty report would throw every guest out at each update of the plugin. Until then relayed requests get "try again",
since "no one" makes open pages forget their sign-in.

## Pi's invite links

Pi has no switch to turn them off. Through the hub:

| Who opens one | What happens |
|---|---|
| Someone not signed in at the hub | They end at the hub, and the link is lost |
| Someone on this Pi's list | They get the link's role as themselves |
| Someone else the hub names | Refused, thanks to 1 above. Without it they would be let in, and never removed by a sync |

- **So the hub has a page** for all below `/_pi-roam/invite/`, which says how people join.
- Without a `PublicAddresses` entry a link has its secret after `#`. With `{ kind: "relay", base, joinUrl }` it is `<joinUrl>/<secret>`, **in the path, which the hub would
  see**.
- `PublicAddresses` takes one entry of each kind. Beside Radius's remote access, one of the two is ignored (Pi's docs, not tried).

## In Pi's pages

- **A title bar item on every page:** `pageHold(self, Switcher)` (`/v1/web`) with `TitleBarItem` (`/v1/web/chrome`). For guests too, and at the local address. Not on
  signed-out and no-access pages, where no plugin runs. At 390 px it takes room from the title, so keep it small.
- **Adding by email inside Share:** `ShareParts` with `slot: "share"` (`/v1/web/things`) draws our part at the top, with the place it is about. It calls an owners-only object of
  ours (`host.serve(…, { admit: admitOwner })`), then Pi's own `share.setRole`.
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

# Gangway: architecture

How it works, why it is that way, and what isn't proven. How Pi and Better Auth really behave is in `docs/proofs/`.

## 1. What it is

One address where you sign in and reach all your Pis, from any browser or phone. No Radius account. Two things in one repository:

- **The hub:** a small server you run. It signs people in, knows your Pis and computers, and passes traffic to them.
- **The plugin:** goes on each Pi. It connects the Pi to the hub, and tells it who may come in.

```text
You ──┐                                  ┌── Mac Pi  + plugin
      ├─ Cloudflare sign-in ─►  Hub  ◄───┼── VPS Pi  + plugin
Bob ──┘                                  └── Computers (pi-env)

Pis and computers call out to the hub. They open no ports.
```

## 2. Decisions

| Topic | Decision |
|---|---|
| Owner | Exactly one. Only the owner connects Pis and computers |
| Guests | Join a Pi by one of its invite links, and by nothing else: with an email, or without one in that one browser. They open what they were given, and connect nothing |
| Sign-in | Any OpenID Connect provider and Google, several side by side, through Better Auth. Documented: Cloudflare Access and Google |
| Verified email | Whoever signs in at the hub is known by email, so only an email the provider says is verified counts. Cloudflare Access most likely doesn't say it, and is believed without, known by its address (`*.cloudflareaccess.com`). No setting does that for another provider: it would let in whoever types the owner's email there. At Google only addresses Google itself vouches for count (`@gmail.com`, or `hd` set). The same verified email is the same person everywhere |
| Host credentials | One random secret for each host, stored as a hash. Better Auth's device flow would need a client for each host, and `pi-env` adapters as well |
| Invite links | Pi's own, whole: role, expiry, uses, names. The hub adds who someone is: their verified email, or a browser that joined without one. The link is what keeps strangers out, not the email. **Whoever has a link can use it,** as often as its maker allows: any number of times in a day, if they change nothing in Pi's window. No email field beside it: one way in is enough, and Pi keeps the only list |
| Switcher | Our own, inside Pi's page. We don't answer Radius's commands in the Mac app |
| On a home screen | The hub is one app for all Pis, and shows the open one in a frame. In a browser's tab each Pi opens at its own address |
| Computers without a Pi | With Pi's own `pi-env`, also beside one that is at Radius |
| Published pages | A folder of files an agent sends. The hub keeps a copy, private or public |
| Webhooks | Pi's own, at the Pi's own address: what a plugin marks `crossSite` is open to anyone. No list or switch of ours beside it. The plugin checks the secret, since only it knows the sender |
| Hosting | Docker on a small server, behind a Cloudflare Tunnel. The hub itself assumes only what section 12 lists |
| Releases | GitHub Actions, from `main` (section 12). Nobody's server is touched: its owner updates it there |

**Not in it:** friends' Pis, extra owner accounts, models, billing, web search, backups, a merged list of all sessions, moving sessions between Pis, public
addresses for dev servers, storing webhooks or sending them again.

## 3. Words

| Word | Means |
|---|---|
| **Owner** | You. The one email in the hub's settings |
| **Guest** | Someone who joined a Pi: one of Pi's people, with a role there |
| **Admission** | What a guest without an email is known by: a random id in a cookie at that Pi's address. It counts once the Pi names it |
| **Webhook** | A route of a Pi's plugin that takes requests from anyone, as a home device or GitHub sends them |
| **Nobody** | Whom the hub doesn't know. It carries them to webhooks alone |
| **Machine** | A computer without a Pi, which runs `pi-env`. People read "computer" |
| **Host** | Anything connected to the hub: a Pi or a machine |
| **Link** | A host's open connection to the hub |
| **Channel** | One browser request or WebSocket carried over a link |
| **Visit** | A browser's right to open one address: a Pi's, a private page's, a dev server's. A cookie there |
| **Forward** | A dev server: a port of a host with an address of its own |
| **Page** | A folder of files an agent published, at an address of its own |
| **App** | The hub on a home screen (`/app`), with a Pi in its frame |

## 4. How we build it: Pi's philosophy

**A requirement, for the hub as well as the plugin.** Follow Pi's thinking, not its file layout: see Pi's built-in plugins, and in its docs
`pi:plugins` section 7, "The shared rules".

- **Features plug into a small core.** Each has its own folder, and one file that declares what it adds: routes, tables, pages, addresses, cleanup. `hub.ts` lists them
  and hands each what it needs from the others. The web app finds their pages by itself.
  - **Some need each other.** Sign-in, hosts and the relay import no other feature. The door needs sign-in; visits needs those four; forwards needs the door, hosts and
    the relay; machines needs hosts and the relay; pages needs the door and hosts. Home's page leads to the app's, and hears of taps from it. Nothing goes in circles.
  - **These can go,** with their folder and their lines in `hub.ts`: guests, pages, forwards, and machines (with its part of `packages/hub/from-pi.ts`). In the plugin:
    switcher, pages, machines. People and forwards can't there: the connection asks for their lists.
  - **Whose an address is, one place says** (`core/labels.ts`): each feature says which it has (`Site.has`), and the front door, the door and whoever gives one ask there. Nobody's
    address is answered as a Pi's that isn't there, so a stranger isn't told which there are.
  - What needs a visit at its address a feature declares with its `site` (`guarded`). What a feature has open for people it closes in
    `recheck`, which the hub calls when a sign-in ended, and every few seconds for one that ran out.
  - **Whoever needs to know a change is told, and asks nothing on a timer.** Whoever owns the data says that it changed (`onChanged`, `onTurned`), and `hub.ts` passes it on: to
    the Pis on their links (section 8), to the hub's pages over a stream. A page's list is a route that says `watched`.
- **Feature by feature, from screen to storage.** Each step ends with something you can use.
- **Access is declared on the route** (`public`, `signed-in`, `owner`, `host`, `pi`) and checked in one place. A route without one doesn't compile. An address below the
  domain has one rule instead: public, a visit that stands, or a Pi's webhook (section 7). There the front door checks which page a WebSocket comes from.
  The hub's own address has WebSockets for hosts alone.
- **Each piece of data has one owner** (section 6). Everything else asks for it or follows it.
- **Nothing is carried over from another version,** neither data nor messages. A feature states its tables as they are now, and a hub that finds others stops at its start and says so.
- **Rules return, one place acts.** "May this person open this Pi?" is a plain function that answers as whom, or no.
- **One concept per file.** Types carry the rules, comments say why.
- **Screens are simple and texts short.** What isn't needed goes. Nothing explains what is obvious.

**Where we leave Pi's way:** the hub has no plugin system, hot reload or versioned contracts. Nobody else extends it.

## 5. Repository

```text
Dockerfile            the hub's image. compose.yaml: the hub and its tunnel on a server
.github/workflows/    check (all tests), release (what comes to main)
scripts/              try (all of it on this computer), dev-pi (a temporary Pi with the plugin), local/ (what they start), icons (draws the hub's)
test/                 all of it with real Pis and a real browser
packages/
  protocol/           what hub and plugin say to each other: types, checks, frames, the arithmetic both ends share, and the logo
  hub/from-pi.ts      what the build takes from Pi's packages: pi-env, Pi's icons
  hub/src/
    main.ts           starts it. owner-link.ts prints the owner's link, healthy.ts says whether it works
    hub.ts            the list of features, and what each gets from the others
    core/             settings, database, routes and their access, the front door, whose an address is, what open pages are told. web/: the web app around the pages
    features/         each: index.ts (what it adds), contract.ts (shared with its page), web/page.tsx (its page)
      sign-in/        Better Auth, who may sign in
      hosts/          what is connected, pairing, credentials
      relay/          links and channels
      door/           coming in at an address that is only for some: tickets, cookies, and the page that asks how to join
      visits/         opening a Pi: who may, the list for the switcher, and webhooks
      guests/         whom each Pi lets in, as it last reported
      home/           the list of Pis
      app/            the hub on a home screen: a Pi in a frame
      pages/          published pages
      machines/       computers without a Pi: the command that adds one, what pi-env asks for, a Pi's way there
      forwards/       dev servers
  plugin/
    keep-up.ts        does what a changing value asks for, and again until it worked
    here.ts           what the hub says at this Pi's address, to the page that asks
    connection/       pairing, the link, passing requests to this Pi, its settings
    people/           who came by a link, the report to the hub, ending sign-ins that are over there
    switcher/         your other Pis, in the title bar
    pages/            the agents' tools to publish, and their switches
    machines/         the hub's computers as Pi's machines, and their dev servers
    forwards/         the dev servers of this Pi's own computer
```

**Stack:** Node and its own `http`, TypeScript run directly, `node:sqlite`, Better Auth, `ws`. The hub's pages are React, built with Vite into files the hub serves.
Tests: Vitest. Add another dependency only with a reason written down.

- For development only: `oidc-provider` (sign-in is tested at a real provider), `playwright-core` (Pi's own pages in a real browser).
- **The protocol** has no I/O, no dependencies and no state, since each part of the plugin gets a copy of its own. So checks of what comes from outside are our own.
- **No Next.js:** the hub is mostly a long-running relay with a few small pages. **No Effect:** Pi doesn't use it, and it spreads through all code around it. One owner
  for each connection closes everything under it: with `AbortSignal` in the plugin, with timers in the hub.

**How the plugin gets onto a Pi** ([proof](proofs/install.md)). It has no runtime dependencies.

- It imports the protocol by path (`../protocol/…`). By package name it doesn't build on a Pi.
- People install `git:github.com/<owner>/gangway`, as other plugins: the default branch, `main`, which only moves for a release. The plugin is left out of the
  `workspaces`, so none of the hub's packages land on a Pi. Its `package.json` says which Pi Roam it needs.
- **The price:** Pi runs npm for it, so the computer needs npm beside Git, and the Mac app brings none. A release of the hub alone shows as an update on every Pi. A
  generated branch with the plugin alone would avoid both, but is one more thing to explain and to keep right.
- A broken plugin is installed all the same, and Pis take it from `main` at once. So `test/install.test.ts` installs it from Git on a temporary Pi and opens a session, on
  `dev` already: `main` takes only commits that passed.

## 6. Who owns what

| Data | Owner | Others |
|---|---|---|
| The owner's email, sign-in settings | Hub settings (`.env`) | |
| Accounts and browser sessions | Better Auth | The hub asks it, and drops what is over |
| Which hosts exist, their names and addresses | Hub, `hosts` | The hub shows them, also inside a Pi |
| Whether a host is online | Hub, `relay` (in memory) | Never stored |
| Which browser may open which address | Hub, `door`: a signed cookie, nothing stored | A visit is a sign-in at one address, and lasts as long. An admission lasts as long as its Pi names it. What is there, and who may open it, is asked each time |
| Published pages: files, links, who may read them | Hub, `pages` | The Pi that made one asks for a change |
| Which hub a Pi is connected to, and its secret | That Pi's plugin, the secret in Pi's vault | The hub has the hash |
| **Who may enter a Pi: links, people, which email or admission is whom** | **Pi itself** | The plugin reports those with a role. The hub keeps the last report |
| **What a person may do in a Pi** | **Pi itself (roles)** | The hub never knows |
| Which of Pi's machines is which computer | That Pi's plugin, `machines` | It follows the hub's list, which comes over the link |
| Which Pis may notify in a browser | That browser: the app's push subscriptions | The Pi has the address it was given. The hub knows nothing of it |
| Dev servers | A Pi's own computer: its plugin, `forwards`. A machine: its pi-env | The hub knows only how their addresses are made |

So the hub answers "who is this?" and the Pi answers "what may they do?".

## 7. Main flows

### Signing in

1. The person opens the hub and picks a provider: **Continue with email** (Cloudflare, which sends a code) or **Continue with Google**. With one provider there is nothing
   to pick, and the hub leads straight to it.
2. Better Auth receives the verified identity.
3. **The gate** asks whether the email is proven, and whether it is still the one of that account. It asks for no list: someone who has an invite link is on none yet. What they may
   open is asked at each request.

[`docs/proofs/sign-in.md`](proofs/sign-in.md) says how Better Auth behaves, and why each of these is needed:

- The gate is `user.validateUserInfo`. It refuses an unverified email, and one that differs from the stored user's.
- **Someone no Pi lets in** can sign in, is told so in one sentence, and can use a link. After an hour the hub forgets them, with account and sign-ins, so strangers don't pile up.
- That Cloudflare is believed is set through `mapProfileToUser`. Never `accountLinking.trustedProviders`: it lets a stranger into the owner's account.
- Only the Better Auth paths we use are let through, each with a body of our own.
- **Each provider has a Better Auth instance of its own**, made when someone first picks it. One that never answers then costs only those who picked it. The owner's
  link has one without providers.
- **Limits of tries are ours, declared on the route**, and Better Auth's is off. Access is judged first, then a host counts by its id, and everyone else by the
  visitor's address (IPv6 by its first half, since one home has billions). A proxy names it in a header (`ADDRESS_HEADER`). Without it everybody shares one limit.
- A browser has one sign-in: a new one ends the one before, so signing out ends all that was opened.
- **The hub's own page shows with one provider too** after a refusal, which it explains, and in a browser that was signed in before: the provider may still know the person
  (Cloudflare does for a day), and going there would undo their signing out. Such a browser is known by the cookie of its ended sign-in, which signing out leaves there.
  So it holds wherever that was ended: at the hub, in Pi, on another device. After 30 days without use it is one more press.
- **Sign out everywhere** ends all of a person's sign-ins, for a lost device or a copied cookie: each would last for as long as someone uses it. Their Pis end theirs too
  (section 8), so a lost phone gets no more notifications either.
- **It lasts 30 days after a browser last used it**, at the hub or at a Pi. Asking whether it stands only reads: the hub asks all the time, and once prolonged
  every sign-in for ever that way.
- What is over the hub deletes itself. Better Auth does so only when someone comes back from a provider, and anyone can begin sign-ins.
- Whoever is refused keeps the page they wanted. The provider may remember them and refuse again at once, which the page says. For Google `prompt: "select_account"`
  helps. Other providers may refuse a prompt they don't know.
- Better Auth reports with a stranger's words in it: only what comes before them is logged. Its tokens are readable in the database, but make no cookie without `HUB_SECRET`.
- A person is their email, never a provider's `sub`: Cloudflare's may change.
- A Google account on another company's address may have been verified long ago, and the address may have a new owner. Those people use the email code, and are told so.

**Cloudflare:** an Access application of type SaaS → OIDC. Only login methods that prove the email may be on for it: the one-time PIN, added by hand, with the policy
Include → Login Methods → One-time PIN. A Pi then decides, so nobody is entered twice. Its free plan has 50 seats, and anyone who completes a login takes one, also when no Pi lets
them in. Turn on seat expiry.

**Way back in:** a command on the server prints a one-time link for the owner, for when a provider is down or misconfigured.

### Connecting a Pi

1. In Pi: **Global → Gangway → Connect**, and enter the hub's address.
2. The plugin makes a random secret and sends the hub its hash with the Pi's name. It shows the code it gets, and leads to the hub.
3. The owner approves it there, seeing the Pi's name, its address to be, and the code to compare.
4. That secret is now this Pi's credential, kept in Pi's vault. The plugin reads it once and keeps it in memory, since a vault may start a program for each answer.

- The Pi makes the secret, so the hub never sends one, and an answer that gets lost costs nothing: the Pi asks again. A code works once, for ten minutes. Pairings wait in
  memory: after a restart of the hub the Pi asks anew.
- **Here the Pi asks,** every five seconds, as OAuth's device flow does (RFC 8628): it has no link yet, and it lasts minutes at most. The hub's page waits for the Pi to come before
  it shows the list, which would call it offline until then.
- A credential works for that one host only. It can't sign in, list other people or act as the owner. It can remove its own host, which is what **Disconnect** does.

### Opening a Pi

Each Pi has its own address, such as `mac.example.com`. Private pages and dev servers open the same way (`features/door/`).

1. The browser asks for it without a visit. It gets a random state cookie there, and is sent to the hub with the state's hash.
2. The hub checks who they are and whether they may open it, and sends them back with a ticket: one use, one minute, for that address and that state. So a ticket is
   of no use in another browser, and nobody can sign someone in as another by a link. Only a service worker at that address could pass one on to whoever began
   the way in, so dev servers and published pages can't have one.
3. The address swaps the ticket for a visit cookie and goes to the plugin's sign-in route in Pi (`/_pi-roam/sign-in/<route>/#route=<the page they wanted>`).
4. Pi signs in the person the hub names, and opens that page. No second login.

[`docs/proofs/pi-side.md`](proofs/pi-side.md) names every part of Pi used here.

- The rule that lets someone in says as whom (`mayOpen`), and the Pi is told exactly that.
- A page that lost its sign-in later is sent to the same route by a small script (`PageHeadScripts`). It may try a few times in a short while, not once per tab.
- **Signing out of one Pi signs out of all:** `/__leave`, where Pi's sign-out goes, ends the whole sign-in at the hub. Ending one visit let people straight back in.
- The hub itself answers `/__leave`, and what a phone needs for its home screen: the manifest and the icons, which it asks for without cookies.
  They are Pi's own files, laid beside the hub's pages by its build, and the same at every Pi, so they tell a stranger nothing.
- **A request whose visit is over gets 401**, which makes an open page of Pi's drop its sign-in and load again. That leads to the hub.
- **Pi's service worker loads pages itself**, and they then arrive with `Sec-Fetch-Dest: empty`. The rule for page loads knows this.
- Answers of a Pi are made `private`: a cache in front would serve them without a visit. They also get `frame-ancestors 'self' <the hub>` beside Pi's own policy.
- A Pi connected under the name of one that was removed gets its address, and a browser that was in there keeps its visit, if that person may open the new one.

### Calling a webhook

A device or a service can't sign in. It asks at the Pi's own address, where Pi has the routes of its plugins: `https://mac.example.com/x/acme.doorbell/ring`.

1. The hub carries a request below `/x/` that no visit counts for as **nobody's** (`mayCall` in `visits/rules.ts`).
2. The Pi's plugin asks Pi's own router whether the route for this method and path is marked `crossSite`, anew each time. If not, it answers 401 and doesn't ask Pi. So a
   route that isn't marked and one that isn't there look the same.
3. Pi runs the route for nobody, and the plugin there checks the secret or the signature. It knows nothing of Gangway.

- **`public` isn't enough.** Pi's plugins mark so what their own pages load before a sign-in, and never meant it for the internet.
- **Body and headers arrive as they were sent,** as a signature needs it. Only what section 10, rule 5 names is dropped, and cookies.
- **Another site's page is nobody too,** whatever cookies its browser sends along: it could call a webhook from anywhere, and gets no more by the visit.
- **What isn't carried as nobody's:** a page load, which goes through the door (Pi's OAuth callback is one). What a Pi's own page asks: it needs the 401 to sign in again. WebSockets.
- **Pi's OAuth callback is marked too,** so anyone can call it, as at Pi's local address. It takes only what belongs to a sign-in that is under way.
- **A Pi that is off** answers 503, after the usual wait for one on its way back (section 8). Nothing is stored or sent again.

### Joining by an invite link

1. The owner, or whoever Pi lets share: **Share → Create link**, Pi's own window. The link is `https://mac.example.com/_pi-roam/invite/<secret>`, also when it was made at the
   Pi's local address or in the Mac app (`PublicAddresses`, a relay's `joinUrl`).
2. The address sends them to the hub, as at **Opening a Pi**. Whoever is signed in there comes back as themself, only straight to Pi's invite page.
3. Everyone else is asked by the hub's page (`/join`): **Continue**, or **Continue with email**, which leads through the sign-in and back to step 2.
4. The hub tells the Pi that this is someone who joins, with this email or admission. Pi asks for their name, makes them a person with the link's role, and signs them in.
5. The plugin tells the hub whole who may enter now, and only then does Pi's page hear that it worked (`joined`). It goes on, and the hub lets it.
6. With an email they sign in at the hub on another device and open the Pi, as the same person.

- **Someone who is in already** is told to the Pi as themself, also with a link, and gets its role. A used, expired or revoked link says so, in Pi's words.
- **The owner is led past the page:** they have everything, and would only use the link up.
- **The hub calls a Pi's people by their email or admission** (`Who`), and Pi has that as their identity (`SignInFlow`). So neither the hub nor the plugin keeps a list, and
  nothing has to be brought in line. With another email someone is another person.
- **Only the invite page is open to someone who joins** (`isInvite`): what is below `INVITE_PATH`, no WebSocket. The hub judges it for each request, and the plugin again.
- **Nothing is used up before someone types a name.** A chat app's preview of a link gets the hub's page, and the Pi hears nothing of it.
- **The secret is in the path,** since a sign-in on the way loses what is after `#`. It is in no log of ours, and Pi's page sends no `Referer`. While someone signs in, the hub's
  database has it as the page to go back to: until they are back, or for ten minutes.
- **In the hub's app** a link opens in the frame like any page of a Pi's. No other Pi can show that page. It can lead there, as any link can, which gives a role to whoever follows it and
  nothing to that Pi.
- **Beside Radius** Pi has one address for links. While Radius has remote access on, we leave it that, as we do the dev servers (`forwards/device.ts`).

**Without an email** (`features/door/`)

- **There is no account and nothing stored:** Better Auth isn't involved, and the hub hears of them from the Pi alone. **Continue** gives the browser an admission: a random id in
  a `__Host-` cookie at that Pi's address, signed for there. Until the Pi names it, it opens the invite page and nothing else.
- **They have that one Pi in that one browser.** No list at the hub, so no switcher, no app, no other Pi, private page or dev server. A home screen that keeps cookies of its own, as
  an iPhone's does, is another browser.
- **They are asked at every link,** until a Pi lets them in, so nobody is held to an earlier choice. Behind the choice the link's secret is after the `#`, by which the invite page is
  told from a link. That way it doesn't pass the hub again.
- **Each choice makes a new admission,** also where one is that doesn't count. Whoever had this browser before may know that one, and would be let in with it. One that counts stays,
  and its person gets the link's role.
- **Only the hub's page can choose:** it leads to `/__admit` with the state's hash, which another page doesn't know. Led there without it, or after ten minutes, they are asked again.
- **A sign-in goes before an admission.** But the hub is only asked when neither counts: a browser that is in without an email stays so there, also after a sign-in at the hub.
- **Their sign-in in Pi is all there is of them** (kind `admission`): once the last one ended, they are out. **Signing out is final,** which Pi doesn't ask about. Their
  profile says so, beside Pi's **Sign out**. Afterwards, and when they were removed, a page says that they need a new link. An admission that counts nowhere stays
  in the browser for that: else the page would lead to a sign-in they never had.
- The cookie is renewed at each page load, with the answer for the switcher: no browser keeps one for longer than 400 days.

**Who is in** (`plugin/people/`)

- Those with a role (`RolePersons`) and an email as identity, or an admission that is signed in. **Global → Gangway → People** lists them by name and email for an owner, not for an Admin or an agent (rule 11).
  Pi's own list has no emails, and a name anyone can type isn't enough to know who used a link. Removing them there is Pi's own (`AllPeople.removePerson`).
- Removed, or without their last role, they are out at the hub at once. Invited again, or back by a link that still works, they are a new
  person: old roles don't come back.
- **Two emails can end up as one person** where Pi stops within the milliseconds in which two use a link for one. That is Pi's to mend, and almost never happens.
- **The report** goes whole, at each connect and each change, one after the other. One the hub didn't take is tried again: it may be what puts someone out. Until then
  Pi refuses them itself. A plain request and not a message on the link: its answer says that the hub took it. 200 people at most, so that it has a bound:
  those with an email, then the others, the first to come first. So nobody is put out by whoever comes later.
- **Nothing is reported before Pi's people are read:** an empty report would throw every guest out at each update of the plugin.
- People and links stay after **Disconnect**. The links work again once the Pi is back at the same address.

**At the hub** (`features/guests/`)

- It keeps the last report of each Pi, also while that is offline. The rows go with their Pi, by a foreign key.
- After each report, what someone may no longer have is closed.
- The owner is always the owner, also where a Pi names their email as a guest's.
- Someone who may not open a Pi gets the same answer as for one that isn't there. A guest who follows a link to a page of the owner's lands on their list.

### Switching between Pis

**At the hub** the list of Pis is the first page. Online first, then by name.

- **A new name leaves the address as it was.** Bookmarks, home screens and the Pi itself have it.
- An offline Pi opens too: its page says so, and goes on to the Pi once that is back. No "last seen": the hub stores only what section 6 says.
- **An open page hears of a change** within a quarter of a second, over one stream for all lists (`/api/changes`, server-sent events), and then asks its list's own route. So what
  someone may see is decided there alone. The hub looks at what the lists answer each person and tells only those for whom that is another answer: a guest doesn't even learn that something
  changed which they may not see.
  - Each new connection counts as a change: something may have been missed. A page that isn't looked at has none.
  - The hub says every ten seconds that nothing is new. Cloudflare ends an answer that is silent for 125 seconds, and a page that hears nothing for 30 connects again: after a sleep a dead
    connection looks like a silent one. It is a word and no comment line, which a page can't see.
  - The page connects again by itself. A browser gives up for good after an answer such as Cloudflare's 502, which is what a restarting hub looks like.
  - It ends with its sign-in, and the page then goes to sign in. One person has 20 at most.
- While the hub can't be reached, the open page says that each status is unknown.
- The frame around pages with a `tab`, and `/api/me`, are the core's. A tab shows to whoever may see its page.

**In a Pi** the plugin has its own switcher in the title bar (`pageHold` with a `TitleBarItem`), beside Radius's. Another Pi opens in the same tab.

- **The hub answers its list itself, at the Pi's own address** (`/__pis`), for whoever has the visit. So a guest gets only the Pis they may open, no Pi asks on
  someone's behalf, and a Pi's secret lists nothing.
- What a page of a Pi can ask, that Pi's plugins can too: the names and addresses of that person's Pis. All are the same owner's, so we accept it.
- **Someone without an email has no menu:** the answer names no hub, by which the page knows it.
- It is asked when a page loads and when the menu opens, never on a timer: each question counts as use of the sign-in.
- **At a Pi's local address there is no hub in between, so no list:** its owner gets a link to the hub, others nothing. The page tells by whether the hub answered.
- **In the Mac app it opens the browser:** the app hands every link elsewhere to it, which a plugin can't change. Best later: Pi's app opens a Pi by its address
  ([pi#13445](https://github.com/earendil-works/pi/issues/13445), open).

### On a home screen

An installed app belongs to one origin: whatever is elsewhere opens in another browser. Each Pi keeps an origin of its own (section 10, rule 3). So the app is the hub, and one
page of it, `/app`, shows a Pi in a frame that fills the screen (`features/app/`).

- **One way in.** The hub's list leads there when it runs as an app (`display-mode: standalone`), and to the Pi's address otherwise. Ticket, visit and Pi's sign-in are the
  same in the frame: hub and Pis are below one domain, so to a browser no cookie there is a stranger's.
- **One switcher,** the one in Pi's title bar. Its links are plain ones and move the frame. **Your Pis** leaves it (`target="_top"`), and so do the hub's notes.
- **Nothing else of the hub's loads in there.** What is asked for all the same, as when a sign-in ended, gets a page that only loads the app again (`outOfFrame`). The hub then
  asks to sign in, on top. Afterwards the app begins with the list: what was open is gone with the sign-in. The app's policy keeps every other site out, so a provider's page too (`frame-src`).
- **Pi's bridge** (`host-bridge` in Pi Roam) says by the origin of its messages which Pi the frame shows, where in it, and whether the person chose light or dark. The app keeps
  that in the browser, and opens there again. An offline Pi says nothing: opened anew, the app shows the one before.
- **The app tells Pi where the screen isn't its own.** Only the outermost page knows. Padding around the frame was the other way. It needs less, but whatever Pi draws to the edge would end
  above the home bar. The message is needed for the route anyway.
- **The keyboard** makes the frame smaller, and Pi sees a smaller window. The hub's ground colour is Pi's, so going there and back is no flash.
- **Back** goes through the frame's pages, as in a tab, then to the hub's list, then out.
- **Pi offers no sign-out in a frame:** it leaves that to whoever frames it. It is at the hub, below **Your Pis**.

**The app's parts** (`features/app/web/`). `hear.ts` says whom the app listens to: the page in its frame, at the address of one of the person's Pis. Whoever listens is a part of its
own, and `page.tsx` puts them together: `follow.ts` for Pi's bridge, `notifications/` for the rest of this section. That one can go, with its few lines around it.

**Notifications** (`features/app/web/notifications/`)

A browser lets no frame ask for them, so the Pi's page asks the app. How is a contract that isn't ours: the plugin [Pager](https://github.com/IsroilovA/pi-roam-pager) has it in its
`spec/`, and any other could speak it. We have our own code for it, and a copy of its cases in our tests. Where no page asks, the app asks nobody and shows nothing.

- **The hub has no part in it.** The Pi encrypts each notification for the browser and sends it to the browser's push service by itself.
- **The person is asked once, for all Pis:** permission is the app's address's. The press on the switch in the frame counts for the page around it too, but only for a moment. So the
  app asks before anything else, and without a press it doesn't ask.
- **Each Pi has a service worker registration of its own,** by its id at the hub: a push subscription belongs to one registration and one key. All run one script, whose address says
  whose it is. Their folders hold no page, so they control none.
- **A tap opens the app with that Pi's page.** An open app takes it, and goes there without loading anew: by Pi's bridge where that Pi is open, else by the frame's address. The service
  worker opens no other Pi and no other site. Apple's browsers follow the address in the push without asking it.
- **A subscription ends** when the Pi's switch is turned off, when the app or the hub's list is open and the Pi is no longer theirs, and with the sign-in. Whoever signs in again turns them
  on again.
- **With a sign-in that is over, the hub's next page clears what the browser kept** (`Clear-Site-Data`, one place in `core/front-door.ts`): service workers with their subscriptions, and what
  was open last. So whoever has the browser next gets nothing of it, whichever way it ended, also where someone just signs in over it. The cookie stays, by which the hub knows such a browser.
- **A window that is still open turns nothing on after that:** the app asks the hub before it subscribes whether the Pi is still theirs.
- **Read elsewhere,** one goes away while the app shows its Pi. The app can't do it for the others: it hears only the Pi in its frame.

## 8. The connection

One WebSocket per host, opened by the host. `pi-env` speaks a fixed format (`pi-server.host.v5`), and ours follows it, so one relay serves both.

- The link carries control messages, and the bytes of HTTP requests in small frames. Each browser WebSocket gets a socket of its own from the host to the hub.
- The paths are pi-env's too (`/v1/servers/<id>/connect` and `/channels/<channel>`), with the host's secret as bearer. The plugin offers its own protocol
  name, so ours can change without breaking machines. It is another one with each change: a hub and a plugin that would misunderstand each other don't connect,
  and Pi's settings say why. The Pi then asks every five minutes, as where the hub doesn't know it: only a person changes that.
- Every channel is opened with who it is for, never with what the browser claims.
- **Flow control:** neither side sends more than the other said it can take. A slow phone slows only its own download.
- **The first 16 requests of a host may have 1 MB on the way,** all others 256 KB. Only that much moves in one round trip, so it is what a large file is held to on a long
  way. More would be faster still there, but on a slow line every click waits behind it ([numbers](proofs/speed.md)). Those of whoever only joins
  or calls a webhook have 16 KB and take none of the 16: what a flood of them sends waits on the link before all else.
- **The hub tells each Pi its computers on the link:** the whole list when the link comes up and after each change, never the change alone. So whatever a Pi missed, the next link
  mends. A machine never gets it.
- **The hub tells each Pi since when its people are signed in at the hub:** the owner, and everyone with an email whom the Pi named. Whole again, when the link comes up and after each
  sign-in that began, ended or ran out (`features/visits/sign-ins.ts`). It says how long ago the oldest sign-in that still stands began, or that there is none, and not when: two computers'
  clocks differ. The Pi ends what it gave them before that (`plugin/people/sign-ins.ts`), but for ten seconds that the word may take: it can't belong to one that still stands.
- **Each connection to the hub is a new one.** Opening a Pi waits for that ([numbers](proofs/speed.md)). One kept open for it would have to be kept warm by asking, and may be dead when it
  is needed.
- **What is on its way back is waited for.** Who asks for a host that left within the last ten seconds, or in the hub's first ten, is answered once it is there, and
  asked again then whether they may. A page load waits two seconds and then says that the host is offline: Pi's service worker shows an empty page after three. A Pi asks for a lost hub again after a quarter of a second, and every five seconds in the end. A silent link is given up after 30.
- **A host that breaks the protocol loses its link** (1002, never the code for a removed host), and comes back afresh. Both ends log it without content. What only its answer
  to one request breaks costs that request alone: the plugin checks its answers with the hub's own check before they go.
- **Everything has an end:** 512 requests and 128 WebSockets for each host, 128 and 64 of them for one person, 512 waiting for one that is on its way back and 128 of them for one person, 52
  MB unsent on a link, 128 MB waiting for all WebSockets of a host, 120 seconds whenever it is the host's turn. The owner has their own 128 and 64 also
  where guests took all of a host's. All who only join count as one person there, and all who call webhooks as another, 32 of theirs at once from one address. A request of either ends after 30 seconds, whatever it is doing, also when it was answered and still sends. A request counts until its browser has the
  whole answer: what nobody reads waits in the hub.
- **What the hub sends of its own** (its pages' files, pi-env) is in memory once for all: whoever asks for much and reads nothing costs none.
- A replaced link closes with exactly `Server host replaced`. pi-env knows it by this text alone.
- **What is different for a machine** is little: the protocol's name, its word for its owner (`relay/link.ts` writes it), and a channel without a browser's request, which is
  a Pi's. A dev server's channel names its `forward`, for Pis and machines alike.
- **On the Pi's side** each request goes to Pi at its local address with a secret mark that only our plugin knows. What the browser sent under those names is dropped.

## 9. Computers and dev servers

A computer without a Pi of its own, which the owner's Pis work on. It runs `pi-env`, Pi's own program for this.

**Adding one** (`hub/features/machines/`)

- One command from the hub: a script of ours, and a code for one computer, good for 15 minutes.
- **The script takes pi-env from the hub**, in the version we tested, and lets `pi-env install` do the rest. Pi's own installer knows only one pi-env for each user, and
  one that is at Radius leaves Radius for whoever gives it a code, without a word.
- **So ours has a folder and a service of its own** (`~/.gangway/pi-env`, `gangway-pi-env`), and one at Radius isn't touched. A computer at another Gangway hub is refused, and
  told how to leave that one first.
- The hub's build lays pi-env's programs beside the pages (26 MB). The package would bring three AI vendors' libraries along.
- **Three addresses are pi-env's** (`oauth.ts`): enrolling, renewing its token, being forgotten. It gets one secret as both of its tokens, so a renewal answers the same.
- The command run again on the same computer keeps it the same one, with a new secret and a newer pi-env, and ends the link with the old secret. A Pi's id can't be taken that way.
- pi-env takes plain http for `localhost` alone, so a hub that is for this computer only (`npm run try`) answers there too. **The command of such a hub installs nothing:**
  pi-env runs in that terminal with a folder of its own, and all of it is gone on Ctrl-C.
- **macOS and Linux.** pi-env's makers call its service on Windows unvalidated, and our script would need a second one in PowerShell.
- In the hub's pages computers have a tab of their own: a Pi is opened, a computer is worked on.

**In a Pi** (`plugin/machines/`)

- Every connected Pi has the hub's computers as machines of Pi's own (`pi.environments.machine`), at once: the hub tells it. The hub's names count: another one
  given in Pi, or a machine deleted there, is put back. While the hub is away, nothing changes.
- Who may use one is Pi's machine rule: an Editor's Use for people, Work for a session's agents. The hub doesn't know.
- **The bytes** are Pi's own client for pi-env (`RemoteExecutionEnv`) over a WebSocket through the hub. A session's worker never has the hub's secret: it goes through a local
  socket of the Pi's server, with a ticket. That alone is good for nothing: whether the agents may work there is asked when it is used, and for as long as the channel is
  open. Once they may not, pi-env stops what was running.
- A Mac that runs a Pi and is a computer at the hub too shows up in its own Pi twice. Both work, so we leave it.
- Removed at the hub, a computer is cut off and out of Pi at once. Added again, it has the same id in Pi.

**Dev servers** (`hub/features/forwards/`, `plugin/forwards/`)

- Pi's port forwards carry them (`ForwardCarriers`), a machine's and the Pi's own. Agents open them with Pi's tools, people in Pi's settings.
- Each is at `fwd--<host>--<id>.example.com`, for the owner only, with a visit for this one address.
- The host knows which there are and answers for the others too. A machine's pi-env keeps them, also while the Pi is off.
- The program is asked as if it were opened at `localhost`. It keeps its own cookies, never for the whole domain, and never sees the visit's.
- **Stricter than Radius:** a front end on one port can't call a back end on another through their addresses. Vite's proxy and its like can, on the computer.
- **On the Pi's own computer we step aside for whoever carries them already.** Pi's Radius plugin does while the Pi is signed in there with remote access on, and has public
  addresses. Pi takes one carrier for each kind of machine, so it is one or the other.

**Computer use** (`badlogic.mac-cu`) needs nothing of ours. macOS gives its two permissions, Accessibility and Screen & System Audio Recording, to the program that started
pi-env: **Pi Roam** where the app is installed, by pi-env's documentation, else **pi-env**.

## 10. Security

A mistake here can give someone a shell on your computers. These are requirements, each with a test. Search the tests for `rule 4` and so on.

1. **Whoever controls the hub controls every Pi and machine.** It is not end-to-end encrypted, and with the tunnel Cloudflare can read along. The README says so.
2. Only the owner's verified email connects or removes hosts. A host may remove itself. A machine's secret does nothing else, and asks for nothing of a Pi's (access `pi`).
3. Each Pi, dev server and the hub have their own origin. Cookies are `__Host-`, never for the parent domain. Only the hub's origin shows a Pi in a frame. Nobody shows
   the hub, a dev server or a published page in one. The hub's app hears only the page in its frame, by the origin the browser names, and gives a Pi
   nothing of another's.
4. Pi addresses share a domain, so browsers treat them as related. Check `Origin` and `Sec-Fetch-Site`: a page of one Pi can't call another, or the hub. At another Pi's webhooks it is nobody.
   It can make one load a page, as any link can: into a tab, or into a frame that then stays empty. A request doesn't say whose frame it is for, so the answer does.
5. The hub decides who someone is. Identity headers from a browser are always dropped (`X-Forwarded-*`, `CF-*`, `X-Gangway-*` and their like).
6. Removing a person, a host or a sign-in closes what is open, not only the next request. A Pi's own sign-ins end with those at the hub, also when it was away meanwhile. One of several
   devices that is signed out alone keeps the Pi's own until the older ones are gone too: it opens nothing without the hub, but may still get notifications, so a lost one needs
   **Sign out everywhere**.
7. Tickets and codes are random, short-lived and single use. Codes typed by people have attempt limits.
8. Host credentials are stored as hashes. Nothing secret or relayed goes to logs.
9. Everything from outside is checked and bounded: sizes, counts, waiting times.
10. If the hub can't tell whether someone may enter, they may not. **What a stranger can reach, without proving anything:**
    - **A Pi's invite page,** 60 requests a minute from one address, where only a link's secret does anything.
    - **What a Pi's plugins mark as a webhook,** 300 requests a minute from one address and 32 at once. Whatever such a route does, anyone can have it do, unless the plugin checks a secret.
      Nobody has no identity in Pi, no WebSocket and no dev server.

    So they can learn whether a Pi or a private page of some name exists, whether that Pi is online and which webhooks it has, and not what it is called now. All who join can take no
    more of a Pi's channels than one person, and all who call webhooks no more than another, each request for 30 seconds at most. So nobody is kept from what they have. From one address
    nobody can keep others from joining or from a webhook, only from several at once.
    A flood from many addresses can still slow a Pi on a thin line: each request brings up to 16 KB before the Pi refuses it. At 10 Mbit/s one address makes a click take
    half a second.
    With an email of their own they also see the hub's list, which is empty.
    **Guests can't lock the owner out:** a host's limits for all of its people don't hold for its owner.
    **A guest without an email** has what the Pi gave them, there and nowhere else. Their cookie is worth nothing at another address, altered, or once the Pi no longer names it. Whoever
    copies it is them, as with any sign-in.
11. Agents get no tool of ours to add people, connect hosts or change the hub. The one exception is publishing pages (section 11): a session's own agents alone, only their
    Pi's own pages, and a person can switch it off in Pi. Dev servers they open with Pi's tools are for the owner alone.

**Accepted:**

- One permission is for all Pis in the app, so once it is given any of them can turn its own notifications on.
- Apple's browsers follow the address in a push without our service worker, so a hostile Pi can open any address there, as any link can.
- A home screen's app shows no address, so a Pi someone took over can show a false sign-in there. A code typed into it opens the hub, and with it every Pi. We
  know no cheap fix.

## 11. Published pages

An agent publishes a **folder of files** with an `index.html`: a page with its images, a file to download, a small site. One HTML file is a folder of one, so there is
one way through the code. The hub keeps a **copy**, so it opens while the Pi is off.

- **Publishing again replaces the whole folder** behind the same link, at once. Each answer is from the old one or the new one, never a mix.
- Files are served as they are. No Markdown or diagrams drawn by the hub: an agent makes HTML of them.
- **Private or public, said when publishing.** Private: only the owner, signed in. Public: anyone with the link, and only when the person asked for that. The tool's
  description says so; nothing can enforce it. Publishing again keeps what it was, unless it says otherwise.
- **Not in it:** programs on the server, sharing with single people, older versions, comments, statistics, expiry.

**The upload** (`protocol/pages.ts`)

- One request: a line of JSON with every file's name and size, then their bytes in that order. So the hub refuses what it won't take before the first byte, and there is no
  form in which a link could be sent. A refused upload is read to its end all the same: a sender hears an answer only then.
- **All files of a page are one file on the hub's disk**, a bundle, and the database says where in it each is. No name from outside is ever a path there.
- The bundle is on the disk before the database names it, and deleted after the database forgot it. What a crash leaves behind the next start removes.
- **Limits:** 50 MB for a file, 90 MB and 1000 files for a page (Cloudflare's free plan takes no request above 100 MB), 200 pages and 2 GB for all of a hub. An upload is given up
  after 30 seconds of silence. At most 256 files are being read at once.
- **On the Pi**, its server reads the files, on whatever machine the session works on, and only where its agents may work. Links in the folder are refused, by name. What starts
  with a dot stays behind (`.git`, `.env`), and the agent is told.

**The address**

- `<32 random characters>.example.com`, or `report.example.com` with a name an agent gave it. A page's id is this label, so another name moves it: the old link stops.
- **A name is free or refused** (`core/labels.ts`), and never changed for the agent: it picks another. The hub asks before the upload and again as it writes, so one of two gets it.
  A new Pi or computer never gets a page's name.
- **A random address is longer than any name's,** so it stays a page's, and whoever has the link reads that the page is gone. At a name that is free again they are asked to sign in, as at
  any address that nobody has.
- **What a browser has from whatever was at a name before opens nothing.** A visit names a person and an admission a browser, and who may open what is there now is asked anew. What
  scripts stored in that browser stays, as it does where a new Pi gets the name of one that was removed.
- What a page asks of the hub, a Pi or a private page is refused as from any other address (rule 4). No cookie is set there but those of a private page's visit.
- Each answer says: no search engine, no guessing of types, not in another site's frame, no copy in a cache without asking again. A service worker is refused: it would go on
  showing a deleted page.
- Scripts, pictures and fonts from elsewhere are allowed. Agents use them, and keeping them out would protect nobody.
- **A page's script can set cookies for the whole domain**, as a Pi's page can. None of ours is taken from there, but enough of them make that browser's requests too large
  for the hub, until they are deleted. Only a sandbox without an address would stop it, and that breaks what pages load of their own.

**Whose they are**

- The list at the hub is the owner's. A page outlives its Pi: no agent can change it then, and the owner can delete it.
- Any session's agents can list, change and delete all pages of their Pi. So a guest who may write to an agent gets the links of all public pages. Switch these tools off where
  guests are (`toolSwitches`, under **Agent tools**): keeping pages apart by session would cost more than it is worth.

## 12. What the hub needs from its server

Node 26.15+, a disk that stays, outgoing internet, and WebSockets passed through. One domain for all, or the app can't show a Pi:

- `hub.example.com` for the hub
- `*.example.com` for Pis, published pages and dev servers, one level deep, which Cloudflare's free certificate covers

**Use a domain without other websites on it**, because of rule 4. Don't put Cloudflare Access *in front of* the hub:
hosts couldn't connect.

**On a server** (`Dockerfile`, `compose.yaml`)

- **The hub listens at a socket file, not at a port.** Other programs on a Linux server reach every port of a container, also one that isn't published. The file is in a
  volume that root alone can open, and cloudflared runs as the same user as the hub. So nobody but the tunnel can say who a visitor is (`ADDRESS_HEADER`), either.
- One namespace for both containers was the other way. It breaks when the hub restarts alone: cloudflared stays in the old one.
- The image is Node and the hub, without a shell. It writes to `/data` and to its socket only. SQLite keeps what is temporary in memory for that.
- Someone's own proxy finds the hub at `127.0.0.1:4600`, and so does every program on that server.
- **Whoever has `sudo` or is in the `docker` group on that server has the hub.** So a Pi there needs a user without either, or a server of its own.

**A release** (`.github/workflows/`): `main` is fast-forwarded to `dev`. If the version in `package.json` has no tag, the tests run, then the image is made for both kinds of
processor, then the tag with a GitHub release. The tag is last and means "it is out", so a run that failed can run again.

- No deploying from GitHub: it would need a key to the server that has the keys to everything.
- Actions are pinned by commit, and there are two, both GitHub's own. No secrets: GitHub's token of each job may do only what that job does, and the one that may write to
  the repository runs none of our packages.
- In a fork nothing is published: `compose.yaml` names another repository's image.

## 13. Where it stands

| Done | In `npm run test:pi`, with real Pis and Chrome |
|---|---|
| One Pi, one owner | Chat, terminal and files in another browser. It comes back after the hub or the Pi restarted. A link that died silently: in both ends' own tests |
| Guests by link | A link made at the local address, for one: the guest joins, is the same on a phone and in the hub's app, gets another role as themself, and is out within five seconds of being removed. A stranger with the used link. Without an email: joining at 390 px, coming back, being removed, signing out |
| Several Pis | From one to the other in two taps at 390 px |
| On a home screen | Chrome as an installed app at 390 px: in, switching, Back, opening again, signing out, a sign-in that ended, an offline Pi. In Safari's engine once by hand, with a scripted Pi |
| Notifications in the app | On, off and on again, two Pis, taps, signing out, a guest: with a small page that speaks the contract, and a stand-in for the push service. With Pager and Google's push service once by hand |
| Published pages | An agent publishes, a stranger reads, its owner makes it private and deletes it. Changing it, moving it to a name and deleting it by the agent: in the plugin's own tests |
| Webhooks | The README's plugin with a right signature, wrong ones and none. Another gets what was sent, byte for byte. Unmarked, only public and unknown routes, another site's page with the owner's cookie, a flood |
| Computers | The real pi-env: commands, files, a terminal, dev servers, the computer use plugin's driver, either end going away |

**Not proven**

- Google's sign-in, what Cloudflare's settings do to pages (it can rewrite email addresses in them), Safari, Windows, a laptop that really sleeps.
- The app on a real phone: its icons, the notch and the home bar, the keyboard on an iPhone, swiping back, signing in at a provider and coming back into the app, links to
  other sites.
- Notifications on any phone. Above all, whether an iPhone lets the app ask after a press in the frame: there is no other way in the app if it doesn't. And
  whether Safari clears all of it with the sign-in.
- On a real server: a broken update, going back, restoring a backup, a restart. The hub runs on one, an Intel processor behind Cloudflare Access and its tunnel, with a Pi on
  Linux and one in the Mac app, and was updated there. The rest was tried on Docker in a Debian container.
- The service that `pi-env install` sets up. A computer beside one at Radius, or with an Intel processor.
- Controlling a screen. The remote desktop did show a Mac's screen through the hub.
- Pi's invite links beside Radius with remote access on: with a plugin in Radius's place only. A link in a mail or chat app, whose browser may not be the one that keeps the
  sign-in, or the admission.
- A webhook of a real sender, through Cloudflare. Its protection against bots may stop one.
- A real Pi's download that runs while its guest is removed. Publishing from another machine than the Pi's own. A reader of a page who stalls for a minute.

**Later, if wanted:** public dev servers, saved links to friends' Pis that open in a new tab, opening other Pis inside the Mac app.

## 14. Tests

**Never touch a Pi that someone uses, or its data.** Test Pis are temporary ones.

**Nothing outlives a run,** also one that is killed. `scripts/local/ends-with-this.ts` gives it a temporary folder of its own, and starts a program that waits for its end:
then it ends what has its HOME or TMPDIR in there, and removes the folder. So tests don't remove what they write.

- **Rules** (who may enter, who may open, which origin may call): plain tests with every case.
- **The connection:** the hub against a scripted host that misbehaves: too fast, too large, silent, gone halfway. The plugin's end against a scripted Pi.
- **Time:** what ends by time runs on a clock of the test's own.
- **End to end:** temporary Pis, the real `pi-env`, Chrome. The plugin also in Pi's own test server.
- **Rule 4** on https at `*.example.com` names that lead to this computer.
- **All local addresses are below `gangway.localhost`.** To a browser `a.localhost` and `b.localhost` are different sites, so it would hold back what it sends on a real domain.
- **Breaking rules on purpose** shows whether a test notices. Do it for every new rule of section 10.
- **On GitHub** all of it runs for `dev`, for pull requests and again for a release, on Linux.
- **Not built:** a run every week against the newest Pi Roam.

## 15. Risks

| Risk | What we do |
|---|---|
| A sign-in or relay mistake opens a computer | Section 10, with a test for each rule |
| Pi Roam is in alpha and changes | We use its `v1` contracts only, which aren't all promised to stay. `connection/`, `machines/` and `pages/` use the most of them |
| `pi-env`'s format is Radius's and can change | Only `machines/`, `protocol/pi-env.ts` and one function of the relay know it. The hub gives the version we tested |
| The hub is down | Pis keep working locally. Keep SSH as a second way in |
| It grows | "Not in it" in section 2 |

## 16. Where to read

| For | Read |
|---|---|
| People, invites, sign-in | `pi:target-api` section 10, Pi's `plugins/sign-in/contract.server.ts` |
| A plugin that does the same for Radius | Pi's `plugins/radius/`: `remote-*`, `roster-sync`, `access-report`, `connector`, `machine-*`, `device-*` |
| How sharing through a relay is meant to work | Pi's repository, `apps/roam/docs/radius-sharing.md` |
| A third-party plugin using the same parts | [pi-roam-tailnet](https://github.com/enkelm/pi-roam-tailnet) |
| A working relay, and its mistakes already found | [OpenRadius](https://github.com/dontpanicv/openradius): `docs/SECURITY.md`, `docs/PROTOCOL.md` and its tests |
| Machines | `pi-env/docs/agent.md` ("Relay host") and `protocol.md` |
| Writing plugins | `pi:writing-plugins`, `pi:plugins` |
| Better Auth | [Generic OAuth](https://better-auth.com/docs/plugins/generic-oauth), [the gate](https://better-auth.com/docs/concepts/users-accounts#callbacks) |
| Cloudflare | [Access as an OIDC provider](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/), [One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/), [policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) |

These are references to learn from, not code to copy. Pi, OpenRadius and pi-roam-tailnet are MIT licensed: if any code is copied after all, keep its notice.

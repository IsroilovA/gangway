# Working on Gangway

Build it the way Pi's own plugins are built: when unsure, see how a built-in one does the same thing.

`docs/architecture.md` says how it works and why. Read the sections you work on, and correct them in the same commit when they are wrong.

## Rules

- **Fix the cause**, not the place where it showed, preferably by removing code.
- **KISS.** Don't overengineer, least of all for cases that almost never happen.
- **No text that adds nothing.** A title gets a description only where someone would otherwise choose wrongly.
- **Look at a changed screen** at desktop and phone width before you call it done.
- **Run `npm run test:pi`** before you call something done: only a real Pi shows how Pi behaves.
- **Measure once before and once after**, not in rounds.
- **Give commands a timeout** that fits them, so nothing hangs forever.
- **The repository is public:** `example.com` everywhere, no real names, addresses or home folders.

## Branches

- Work goes to `dev`. `main` is what people install, and GitHub publishes from it.
- A release raises the version in `package.json` on `dev`, then fast-forwards: `git push origin dev:main`. Never by a pull request, whose merge would
  make the branches drift apart. Only when the owner asks for it.

## Considered

Left out for a reason; don't add them unasked.

- A way of our own to add people, such as an email field in Share: Pi's invite links are the one way in, with roles, expiry and names.
- Roles or a guest list at the hub: Pi has them, and two lists would drift apart.
- A setting to trust a provider's emails: at the wrong one, anyone could be the owner.
- A frame around Pis in a browser's tab: their own addresses do there. The app on a home screen needs one.
- The hub inside the plugin: agents on that Pi could read its secrets.
- Deploying from GitHub: whoever took over the account would have every Pi.
- Effect, Next.js: Pi uses neither, and the hub is mostly a relay.

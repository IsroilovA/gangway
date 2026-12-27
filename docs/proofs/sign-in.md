# Proof: sign-in through Better Auth

**Answer: it works for any OpenID Connect provider, with Google beside it.** The gate `user.validateUserInfo` runs for new and returning sign-ins, but alone it isn't enough. This
says what else is needed and why. Tried with better-auth 1.7.32, Node 26.15.1 and oidc-provider 9.16.4, also in Chromium. `packages/hub/test/sign-in.test.ts` repeats the main
parts.

## A verified email, with only a discovery address

`genericOAuth({ config: [{ providerId, discoveryUrl, clientId, clientSecret, scopes: ["openid", "email", "profile"], pkce: true, requireIdTokenVerification: true, … }] })`. The
browser posts to `/sign-in/social`, and the provider's redirect address is `/api/auth/callback/<providerId>`.

- With `requireIdTokenVerification`, a provider without usable `issuer` and `jwks_uri` is skipped instead of accepted unverified.
- `Owner@Example.com` is stored and compared as `owner@example.com`.
- If the ID token has an email, userinfo is never asked. So a provider that says `email_verified` only in userinfo is refused.

**Unverified is refused, and missing too.** How Better Auth passes it on:

- **A missing `email_verified` silently becomes `false`.** The raw claims are in `source.oauth.profile`.
- A provider that is believed without the claim is marked so in its `mapProfileToUser`: `(profile) => ({ emailVerified: … })`. Letting people through in the gate alone would store
  them as unverified, and Better Auth then refuses to link their other providers.
- **A trap:** `genericOAuth` spreads all claims over its own result, so a claim literally named `emailVerified: true` beats `email_verified: false`. Our `mapProfileToUser` reads
  `email_verified` again and so closes it.
- **Don't use `requireEmailVerification`** on a provider. It refuses, but only after creating the user and the account.

## The gate

- Who isn't on the list is refused with our own code (`?error=not_invited`), and leaves no rows.
- **Someone taken off the list keeps their old user, account and session** until we delete them. So the list is checked on every request too.
- Someone taken off between the gate and the making of the session is stopped only by `databaseHooks.session.create.before` (returning `false`).

## The same email is one person

- The same verified email at several providers, or with a new `sub` at the same one, is one user with several accounts. The same `sub` at two providers is two people.
- **Never set `account.accountLinking.trustedProviders`.** It links *unverified* emails: a stranger gets into the owner's account that way.
- **The email behind a `sub` can change.** Better Auth finds returning people by `sub`, shows the gate the new email, and signs in the *stored* user. So the gate compares the two
  (`ctx.context.internalAdapter.findUserById(user.id)`) and refuses with `email_changed`.
- **`/link-social` with an ID token never asks the gate.** We don't let that path through.

## Several providers

- A provider that is down at the start is skipped, and tried again when someone picks it.
- **One that accepts connections but never answers blocks everything:** Better Auth sets no time limit on discovery, and every request waits for it. So each provider has an
  instance of its own.
- **Google and other companies' addresses:** Google is only sure about who owns an address when it ends in `@gmail.com`, or when `hd` is set. For another address
  `email_verified: true` means it was verified *once*, and it may have a new owner since
  ([Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)). We refuse those.

## Cloudflare Access: read only, not tried

- **`email_verified` is most likely missing.** [Cloudflare's page](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)
  names no such claim, and other projects write that Access's ID tokens lack it. So Cloudflare has to be believed without, or nobody gets in through it.
- **That means to believe every login method switched on** in that Access application. The PIN proves the address. A generic OIDC method behind Access may not.
- **`sub` may change** when a user is removed and comes back. The docs say so of
  [Access's other token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/). They stay one person here.
- PKCE has to be switched on in the Access application. We always send it.
- Better Auth's built-in `cloudflare` provider is something else: accounts of Cloudflare's dashboard.

## The owner's one-time link

The `magicLink` plugin, called from a second process on the same database: `auth.api.signInMagicLink({ body: { email, callbackURL, errorCallbackURL }, headers: new Headers() })`.
`sendMagicLink` prints the address instead of mailing it.

- It works once, also before the owner ever signed in, and a later provider sign-in is the same person.
- `storeToken: "hashed"`: the default keeps it readable in the database.
- The gate doesn't run for a returning person here. `session.create.before` covers it.
- It has an instance without providers, so that it works while a provider hangs.
- Opening the address uses it up, so a program that previews links would too. And it is a secret in an address: query strings stay out of the logs.

## Ending someone's sessions at once: delete the user

```ts
const { internalAdapter } = await auth.$context;
const found = await internalAdapter.findUserByEmail(email); // lower case
if (found) await internalAdapter.deleteUser(found.user.id); // sessions, accounts, user
```

- **Leave `session.cookieCache` off** (the default): through it a deleted user still has a session.
- This ends sign-ins, not open connections. The hub closes those itself.
- `internalAdapter` isn't Better Auth's advertised API. Keep it in one file and pin the version.

## What else has to be set

- **Only the Better Auth paths we use are let through.** An allow list is safer than `disabledPaths` when an update adds one. `/sign-in/social` also takes ID tokens directly,
  for which `genericOAuth` has no switch, so the hub writes that body itself.
- `__Host-` cookies: `advanced: { useSecureCookies: false, cookiePrefix: "__Host-hub", defaultCookieAttributes: { secure: true } }`. By itself Better Auth uses `__Secure-`.
- **Better Auth's limit of tries is off, and ours counts.** Its own allows 3 sign-ins in 10 seconds for each address, and where it doesn't know the address everybody shares the 3.
- The providers' tokens aren't kept: `databaseHooks.account.create.before` empties them, and `updateAccountOnSignIn: false` keeps them empty.

## Not proven

- The real Cloudflare Access and the real Google. Safari and Firefox.
- Updating from an older Better Auth database.

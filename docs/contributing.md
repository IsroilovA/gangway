# Work on it

Read [`AGENTS.md`](../AGENTS.md) first: it has the rules, for people and agents alike. [The architecture](architecture.md) says how everything works and why, and [`proofs/`](proofs) how Pi and
the sign-in library really behave.

Start from the branch `dev`, and send pull requests there. `main` is what people install.

## Run it and check it

```sh
npm install --ignore-scripts
npm run try        # a hub and two temporary Pis on your computer
npm run format
npm run check      # types, lint, and Pi's own check of the plugin
npm test
npm run test:pi    # with real temporary Pis and Chrome, three minutes
```

`npm run test:pi` needs openssl and internet. `CHROMIUM_BIN` names another browser than Chrome.

For the plugin alone, `node scripts/dev-pi.mjs .` starts one temporary Pi and applies each change you save ([more](proofs/install.md#during-development)).

## Release it

For whoever owns the repository. What comes to `main` is published: Pis take the plugin from there, and GitHub Actions makes the hub's image and a release.

1. On `dev`, raise the version. Commit and push it, and wait until its check has passed.

   ```sh
   npm version 0.2.0 --no-git-tag-version
   ```

2. Publish it:

   ```sh
   git push origin dev:main
   ```

If the run fails halfway, run it again. Without a new version nothing is made, but Pis get the plugin all the same.

**Whoever can push to `main` controls every hub and Pi that updates from it.** Give that to few people, with two-factor sign-in.

## Set up a repository of your own

For a fork, once:

1. Put your own name in the places that `git grep isroilova/gangway` finds, in lower case.
2. Push `main` first, so that it becomes the default branch: Pis take that one. This publishes the first version. Then push `dev`.
3. After that first release, make the package `gangway` public, in its settings on GitHub. It starts private.
4. **Settings → Rules → Rulesets:** add a branch ruleset for `main`, with nobody on its bypass list.
   - Turn on **Restrict deletions**, **Block force pushes**, and **Require status checks to pass** with the check `check`.
   - Leave **Require a pull request** off, which would refuse the push of a release. Also **Require linear history**, which would refuse the merges on `dev`.
5. Turn on **Dependabot alerts**, or nobody tells you when a dependency gets a security hole.
6. Turn on **Private vulnerability reporting**, which [`SECURITY.md`](../SECURITY.md) leads to.

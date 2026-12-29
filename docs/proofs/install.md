# Proof: how the plugin gets onto a Pi

**Answer: from this repository's `main`, without publishing on npm,** if the plugin imports the protocol by path and is left out of `workspaces`. Tried with Pi Roam 1.12.0
and Node 26.15.1 on macOS. `test/install.test.ts` repeats it in each `npm run test:pi`.

## Installing from Git

Pi fetches one commit and copies the **whole** repository, without `.git`. It reads `chord.plugins` in the root `package.json`. Then it runs
`npm install --omit=dev --legacy-peer-deps --ignore-scripts` at the workspace root when the root's `workspaces` lists the plugin, else in the plugin's folder.

| Layout | Loads | On the Pi |
|---|---|---|
| All packages are workspaces, protocol imported by name | **no** | |
| The same, protocol imported by path | yes | 29 MB: the hub's packages too |
| **The plugin left out of `workspaces`** | yes | no packages |

- **By name it doesn't build,** neither for the server nor the worker nor the web: npm links a workspace, and Pi refuses the link's real place
  (`resolves outside the node_modules`). TypeScript, the hub and `pi-roam plugin check` accept it, so only a real Pi shows this.
- **By path** each part gets a copy of the protocol, so that must hold no state.
- The computer needs Git and npm. The Mac app's own Node comes without npm: without one on the `PATH` the install fails with `spawn npm ENOENT`.
- Pi refuses a Git source that holds a link, or an `.npmrc` where it installs (read in Pi's code, not tried).
- Pi refuses `file://`, and uses a plain path in place. So the test installs `git:…` with Git's `url.<folder>.insteadOf`, and Pi's real way runs.

## Updating

- **Any new commit on the branch is an update**, also one that touches only the hub. It reloads the plugin, which drops its link for a moment. A tag (`@v0.2.0`) never updates.
- Server, running worker and open page change without a reload.
- A Pi shows the commit as the source's version, and `plugin.json`'s `version` as the plugin's.
- **A broken version is installed all the same:** Pi fetches, switches, then builds. Parts that built are replaced, the others not.

## During development

```sh
node scripts/dev-pi.mjs                    # starts a temporary Pi, prints an owner link, watches. Ctrl-C stops and removes it
node scripts/dev-pi.mjs pi login --link    # another link: each works once
node scripts/dev-pi.mjs pi plugin list     # any pi-roam command
node scripts/dev-pi.mjs --name two         # a second one beside it (--name two also before "pi")
```

- By itself Pi only notices a change and waits for **Apply**. The script runs `pi-roam apply` when `packages/plugin` or `packages/protocol` changed. A syntax error is
  reported with file and line, and the next save mends it.
- **Without a model no session starts, and without a session no worker code runs.** So the script gives it a model that never answers. Sending a message there shows errors.
- It runs the Pi Roam in the repository's `node_modules`. Pi refuses a folder that the running Pi Roam is in ("holds a plugin folder"), so it gets a copy of the plugin,
  the protocol and `package.json`, made anew before each apply. In a folder of links to them Pi finds no plugin.
- **Open a Pi at `localhost` or `127.0.0.1`.** It answers "Forbidden" at `anything.localhost`. The hub can use such names.

## Not proven

The Mac app, a private repository, Linux beyond the tests, Windows.

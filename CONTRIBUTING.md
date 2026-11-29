# Contributing

Setup and the commands for building and testing are in the [README](./README.md#development).

## Change intents

A pull request that changes what users of a package get (its `src/`, or `dependencies`,
`peerDependencies`, `engines` or the entry points in its `package.json`) adds a change intent:

```sh
pnpm change
```

It asks for the packages, the bump type of each (`patch`, `minor`, `major`) and a summary, and
writes `.changeset/<name>.md`. Commit that file with the change. The summary is the changelog
entry: write it for users of the package. Without the prompts:

```sh
pnpm change --bump patch --summary "Fix ..." rsbuild-plugin-vanilla-extract
```

A change that needs no release (a refactor, a comment) records that with `--bump none`. The
`Change intents` check of CI fails when an intent is missing. `pnpm change status` prints the
pending intents and the versions they lead to.

## Releases

Releases are made by `.github/workflows/release.yml` (the logic is in `scripts/release.mjs`),
on every push to `main`:

1. With pending intents, it runs `pnpm version -r` on the `release` branch, reset to `main`:
   the new versions go into the `package.json` files, the entries into each package's
   `CHANGELOG.md`, and the consumed intents into `.changeset/ledger.yaml`. It force-pushes the
   branch and opens or updates the pull request "chore: release v<version>", whose body is the
   new changelog section, and starts CI on it. Do not push to that branch: the next run
   replaces it. Without pending intents, a run closes an open release pull request and
   deletes the branch.
2. Merging the release pull request publishes: the next run sees a version that is not on npm
   and runs `pnpm publish -r` with npm trusted publishing (no token; with provenance). Then it
   creates the tag `v<version>` and a GitHub Release with the changelog section.

Every step checks npm and GitHub first, so a failed run can be started again from the Actions
tab (Release, "Run workflow" on `main`).

## Maintainers: setup

Repository settings:

- Actions, General, Workflow permissions: enable "Allow GitHub Actions to create and approve
  pull requests" (the workflow opens the release pull request).
- Branch protection of `main`: require the checks `Change intents`, `Test (Node 22)`,
  `Test (Node 24)`, `Test (Node 26)`, `Windows (Node lts)` and the four `Compat (...)` jobs. Do
  not protect the `release` branch: the workflow force-pushes it.

npm can only trust a workflow for a package that exists, so the first release (0.1.0) is
published by hand. Until then the release workflow does nothing and says so in a notice; intents
merged in the meantime apply to the release after 0.1.0.

1. From an up-to-date, clean checkout of `main`, with an npm account that has two-factor
   authentication:

   ```sh
   pnpm install
   pnpm login
   pnpm --filter rsbuild-plugin-vanilla-extract publish
   ```

   `prepack` builds the package; pnpm asks for the one-time password.

2. On npmjs.com, in the package's settings, add a trusted publisher: GitHub Actions,
   organization or user `YiCChi`, repository `rsbuild-plugin-vanilla-extract`, workflow
   filename `release.yml`, no environment. Then set publishing access to "Require two-factor
   authentication and disallow tokens".

3. Start the Release workflow on `main` (or merge the next pull request). It creates the tag
   `v0.1.0` and its GitHub Release. Nothing else is done by hand after that.

# Contributing

Setup and test commands: [README](./README.md#commands).

## Change intents

A pull request that changes what users of a package get adds a change intent. That is a
change to its build (`src/`, `rslib.config.ts`, `tsconfig.build.json`) or to the
`package.json` fields that users install or load: `dependencies`, `optionalDependencies`,
`peerDependencies`, `peerDependenciesMeta`, `engines`, `type`, the entry points (`exports`,
`main`, `types`, `bin`, `imports`), `files`, `sideEffects`, `publishConfig`.

```sh
pnpm change
```

It asks for the packages, the bump type of each (`patch`, `minor`, `major`) and a summary,
and writes `.changeset/<name>.md`. Commit that file with the change. The summary becomes the
changelog entry, so write it for users of the package. Without the prompts:

```sh
pnpm change --bump patch --summary "Fix ..." rsbuild-plugin-vanilla-extract
```

A change that needs no release (a refactor, a comment) uses `--bump none`. The
`Change intents` CI check fails when an intent is missing. `pnpm change status` prints the
pending intents and the versions they lead to.

Until a package is on npm, its intents can only be `--bump none`: pnpm would fold any other
into the first release, which is published by hand as it is (see below). The CI check
enforces this.

## Releases

`.github/workflows/release.yml` runs `scripts/release.mjs` on every push to `main`:

1. With pending intents, it resets the `release` branch to `main` and runs `pnpm version -r`
   there: new versions go into the `package.json` files, entries into each package's
   `CHANGELOG.md`, consumed intents into `.changeset/ledger.yaml`. It pushes the branch,
   opens or updates the pull request "chore: release v<version>" with the new changelog
   section as its body. A run that would push the same content pushes nothing. Do not push
   to that branch; the next run replaces it. Without pending intents, a run closes an open
   release pull request and deletes the branch.
2. The release pull request's CI run waits for a maintainer's approval (GitHub holds
   workflow runs of pull requests opened by `github-actions[bot]`): approve it on the pull
   request, then merge. Merging publishes. The run for the merge commit finds a version that
   is not on npm; one job builds and packs it (no publish credentials there), the next
   publishes the tarball with npm trusted publishing (no token, with provenance) from the
   `npm` environment. Then it creates the tag `v<version>` on the merge commit and a GitHub
   Release from the changelog section.

Every step checks npm and GitHub first, so a failed run can be re-run from the Actions tab.

### When publishing fails

Only the run of the commit that introduced a version publishes it; a later run refuses, as
it would publish later commits under that version. Re-run the failed jobs of that commit's
Release run. If that is not possible, check out that commit and publish it by hand (step 1
of "Publishing by hand" below); the next run creates its tag and GitHub Release.

## Maintainers: setup

Repository settings:

- Actions, General, Workflow permissions: enable "Allow GitHub Actions to create and approve
  pull requests".
- Environments: create `npm`, with deployment branches and tags limited to the branch
  `main`.
- Branch protection of `main`: require the check `CI` (GitHub Actions), the last job of
  `ci.yml`. The release pull request gets it from its own CI run, once approved (see
  "Releases"). Do not protect `release`: the workflow force-pushes it.

### Publishing by hand

npm trusts a workflow only for a package that exists, so the first version of a new package
is published by hand. Until it is on npm, the release workflow does nothing and says so in
a notice. Step 1 is also the fallback of "When publishing fails".

1. Check out the commit of the version (clean, on `main`) and publish it, with an npm
   account that has two-factor authentication:

   ```sh
   pnpm install
   pnpm login
   pnpm --filter rsbuild-plugin-vanilla-extract publish
   ```

   `prepack` builds the package; pnpm asks for the one-time password. For the first
   version, tag that commit right after (`<name>@<version>` once the workspace has more
   than one public package):

   ```sh
   git tag v<version>
   git push origin v<version>
   ```

2. For a new package: on npmjs.com, in the package settings, add a trusted publisher:
   GitHub Actions, user `YiCChi`, repository `rsbuild-plugin-vanilla-extract`, workflow
   `release.yml`, environment `npm`. Then set publishing access to "Require two-factor
   authentication and disallow tokens".

3. Run the Release workflow on `main` (or merge the next pull request). It creates the
   GitHub Release.

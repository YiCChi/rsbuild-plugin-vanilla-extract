# Contributing

For architecture internals and design decisions, see [`docs/design.md`](./docs/design.md).

## Repository layout

| Directory                                 | Package                                        | Contents                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `packages/rsbuild-plugin-vanilla-extract` | `rsbuild-plugin-vanilla-extract`               | the plugin (TypeScript, built with Rslib), unit and build tests                                                           |
| `tests/harness`                           | `@rsbuild-plugin-vanilla-extract/harness`      | shared temp-dir, process, and Playwright browser helpers for test suites                                                  |
| `tests/e2e`                               | `@rsbuild-plugin-vanilla-extract/e2e`          | Rsbuild builds, dev server, watch mode, persistent cache, browser HMR (Playwright)                                        |
| `tests/conformance`                       | `@rsbuild-plugin-vanilla-extract/conformance`  | vanilla-extract's fixtures built with this plugin and `@vanilla-extract/webpack-plugin`, compared                         |
| `tests/integrations`                      | `@rsbuild-plugin-vanilla-extract/integrations` | Rslib, Rstest, Rspress, storybook-rsbuild, Modern.js through their CLIs, Rsdoctor; the docs' snippets, options, and links |
| `tests/release`                           | `@rsbuild-plugin-vanilla-extract/release`      | tests of `scripts/release.mjs` and of the repository's facts (`node:test`)                                                |
| `docs`                                    |                                                | user documentation and `design.md` for contributors                                                                       |
| `scripts`                                 |                                                | `ensure-plugin-dist.mjs` (builds `dist/` when stale), `lint-package.mjs`, `check-compat.mjs`, `release.mjs`, `pnpm.mjs`   |

## Development commands

pnpm (the version in `packageManager`) downloads the Node.js of `devEngines.runtime` on install. The plugin itself supports Node.js `>=22.22.0`.

```sh
pnpm install
pnpm build          # build the plugin
pnpm fmt            # oxfmt; pnpm fmt:check only checks
pnpm lint           # rslint
pnpm typecheck      # tsc in every package (builds the plugin first when dist/ is stale)
pnpm test           # every package's tests, one package at a time
pnpm lint:package   # publint on the packed tarball
pnpm check:compat 2.3.0 1.17.1   # test the packed plugin on these @rsbuild/core and @vanilla-extract/css versions
pnpm bench          # benchmark against @vanilla-extract/webpack-plugin (--files 300)
```

Run a single test suite:

```sh
pnpm --filter rsbuild-plugin-vanilla-extract test
pnpm --filter @rsbuild-plugin-vanilla-extract/e2e test
pnpm test:conformance                       # UPDATE_CONFORMANCE_README=1 rewrites its tables
pnpm --filter @rsbuild-plugin-vanilla-extract/integrations test
pnpm --filter @rsbuild-plugin-vanilla-extract/release test
```

The browser tests need Chromium:
`pnpm --filter @rsbuild-plugin-vanilla-extract/e2e exec playwright install chromium`. Without it they skip on a local machine; with `CI` set they fail.

CI (`.github/workflows/ci.yml`; the steps of the suites are in `test-core.yml` and `test-conformance.yml`, the shared setup in `.github/actions/setup`) runs the format check, lint, typecheck, tests, and `lint:package` on Linux and Windows; on Linux with the `engines` floor and newer Node.js release lines. `check:compat` runs on the lowest and latest `@rsbuild/core` and `@vanilla-extract/css`, and the conformance suite also runs once at the floor of the compatibility claim (`tests/conformance/floor.json`). CI also runs once a week, and `conformance-versions.yml` runs the conformance suite weekly at other versions of vanilla-extract (`tests/conformance/README.md`).

## Documentation checks

Root `README.md` is a symlink to [`packages/rsbuild-plugin-vanilla-extract/README.md`](./packages/rsbuild-plugin-vanilla-extract/README.md) so GitHub and npm show the same homepage.

Code blocks in `docs/*.md` and the package README carry test attributes after the language, which GitHub and npm do not render:

- `fixture="<fixture>/<file>"`: `tests/integrations/tests/docs.test.ts` writes the block into a copy of that fixture in `tests/integrations/fixtures` and builds it with the tool's CLI. A JSON block must be part of the fixture's file.
- `file="<fixture>/<file>"`: the block equals that fixture file (after an optional first `// <name>` comment line).

The same test suite type-checks every `ts` / `tsx` block, verifies that the package README's options table lists every option of `PluginVanillaExtractOptions` and names every export, checks peer/Node/pattern facts against source, and verifies that relative links, GitHub repo links, and anchors resolve without duplicates.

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

# rsbuild-plugin-vanilla-extract

Monorepo of `rsbuild-plugin-vanilla-extract`. The package README in
[`packages/rsbuild-plugin-vanilla-extract`](./packages/rsbuild-plugin-vanilla-extract/README.md)
is the one npm shows; the other user docs are in [`docs/`](./docs). Change intents and
releases: [CONTRIBUTING.md](./CONTRIBUTING.md).

## Layout

| Directory                                 | Package                                        | Contents                                                                                                                |
| ----------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `packages/rsbuild-plugin-vanilla-extract` | `rsbuild-plugin-vanilla-extract`               | the plugin (TypeScript, built with Rslib), unit and build tests                                                         |
| `tests/e2e`                               | `@rsbuild-plugin-vanilla-extract/e2e`          | Rsbuild builds, dev server, watch mode, persistent cache, browser HMR (Playwright)                                      |
| `tests/conformance`                       | `@rsbuild-plugin-vanilla-extract/conformance`  | vanilla-extract's fixtures built with this plugin and `@vanilla-extract/webpack-plugin`, compared                       |
| `tests/integrations`                      | `@rsbuild-plugin-vanilla-extract/integrations` | Rslib, Rstest, Rspress, storybook-rsbuild, Modern.js through their CLIs; the docs' snippets, options and links          |
| `tests/release`                           | `@rsbuild-plugin-vanilla-extract/release`      | tests of `scripts/release.mjs` (`node:test`)                                                                            |
| `docs`                                    |                                                | user docs, and `design.md` for contributors                                                                             |
| `scripts`                                 |                                                | `ensure-plugin-dist.mjs` (builds `dist/` when stale), `lint-package.mjs`, `check-compat.mjs`, `release.mjs`, `pnpm.mjs` |

## Commands

pnpm (the version in `packageManager`) downloads the Node.js of `devEngines.runtime` on
install. The plugin itself supports Node.js `>=22.22.0`.

```sh
pnpm install
pnpm build          # the plugin
pnpm fmt            # oxfmt; pnpm fmt:check only checks
pnpm lint           # rslint
pnpm typecheck      # tsc in every package (builds the plugin first when dist/ is stale)
pnpm test           # every package's tests, one package at a time
pnpm lint:package   # publint on the packed tarball
pnpm check:compat 2.3.0 1.21.0   # the packed plugin on these @rsbuild/core and @vanilla-extract/css versions
```

One suite:

```sh
pnpm --filter rsbuild-plugin-vanilla-extract test
pnpm --filter @rsbuild-plugin-vanilla-extract/e2e test
pnpm test:conformance                       # UPDATE_CONFORMANCE_README=1 rewrites its tables
pnpm --filter @rsbuild-plugin-vanilla-extract/integrations test
```

The browser tests need Chromium:
`pnpm --filter @rsbuild-plugin-vanilla-extract/e2e exec playwright install chromium`. Without
it they skip on a local machine; with `CI` set they fail.

CI (`.github/workflows/ci.yml`) runs the format check, lint, typecheck, tests and
`lint:package` on Linux and Windows; on Linux with every Node.js release line that is not
end-of-life, the oldest at the floor of `engines`. `check:compat` runs on the lowest and
latest `@rsbuild/core` and `@vanilla-extract/css`. CI also runs once a week. Its last job,
`CI`, passes when all the others pass; branch protection requires it.

## Docs

Code blocks in `docs/*.md` and the package README carry test attributes after the language,
which GitHub and npm do not render:

- `fixture="<fixture>/<file>"`: `tests/integrations/tests/docs.test.ts` writes the block into
  a copy of that fixture in `tests/integrations/fixtures` and builds it with the tool's CLI.
  A JSON block must be part of the fixture's file.
- `file="<fixture>/<file>"`: the block equals that fixture file (after an optional first
  `// <name>` comment line).

The same test checks that the package README's options table lists every option of
`PluginVanillaExtractOptions`, and that relative links and anchors resolve.

## License

[MIT](./LICENSE). Parts of the plugin are ported from
[vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract) (MIT, Copyright (c) 2021 SEEK),
and one pattern follows [mlly](https://github.com/unjs/mlly) (MIT); see
[`THIRD_PARTY_NOTICES.md`](./packages/rsbuild-plugin-vanilla-extract/THIRD_PARTY_NOTICES.md).

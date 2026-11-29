# rsbuild-plugin-vanilla-extract

[vanilla-extract](https://vanilla-extract.style) for [Rsbuild](https://rsbuild.rs): `.css.ts`
files are compiled and evaluated with Rspack's `importModule` in a dedicated layer of the same
compilation, and their CSS goes through Rsbuild's CSS pipeline. No Babel, no esbuild, one runtime
dependency (`@emotion/hash`). Production class names are the same as those of
`@vanilla-extract/webpack-plugin`.

- Package: [`packages/rsbuild-plugin-vanilla-extract`](./packages/rsbuild-plugin-vanilla-extract)
  (its README is the one published to npm)
- Documentation: [`website/`](./website), an Rspress site in English and Simplified Chinese
  (`website/docs/en`, `website/docs/zh`)
- Design notes: [`docs/design.md`](./docs/design.md)
- Repository: <https://github.com/YiCChi/rsbuild-plugin-vanilla-extract> (issues: [GitHub issues](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/issues))
- Changelog: [`packages/rsbuild-plugin-vanilla-extract/CHANGELOG.md`](./packages/rsbuild-plugin-vanilla-extract/CHANGELOG.md)
- Change intents and releases: [`CONTRIBUTING.md`](./CONTRIBUTING.md)

## Workspace

| Directory                                 | Package                                        | What it is                                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/rsbuild-plugin-vanilla-extract` | `rsbuild-plugin-vanilla-extract`               | the plugin (TypeScript, built with Rslib), with its unit and build tests                                                                                           |
| `tests/e2e`                               | `@rsbuild-plugin-vanilla-extract/e2e`          | Rsbuild builds, dev server, watch mode, persistent cache, browser HMR (Playwright)                                                                                 |
| `tests/conformance`                       | `@rsbuild-plugin-vanilla-extract/conformance`  | vanilla-extract's own fixtures built with this plugin and with `@vanilla-extract/webpack-plugin`, compared; results in its [README](./tests/conformance/README.md) |
| `tests/integrations`                      | `@rsbuild-plugin-vanilla-extract/integrations` | Rslib (bundle and bundleless), Rstest, Rspress, storybook-rsbuild and Modern.js through their CLIs; the docs' configuration snippets and the migration example     |
| `tests/release`                           | `@rsbuild-plugin-vanilla-extract/release`      | tests of `scripts/release.mjs` (node:test)                                                                                                                         |
| `website`                                 | `@rsbuild-plugin-vanilla-extract/website`      | the documentation site, styled with the plugin itself                                                                                                              |
| `docs`                                    |                                                | design notes and drafts of upstream issues (`docs/upstream`, not filed); the M0 spike is in git history (`f718207`)                                                |
| `scripts`                                 |                                                | `ensure-plugin-dist.mjs`: builds the plugin before a suite or a typecheck when `dist/` is stale; `lint-package.mjs`: `pnpm lint:package`; `release.mjs`: releases  |

## Development

Requirements: pnpm (the version in `packageManager`). pnpm downloads the Node.js of
`devEngines.runtime` on install; the plugin itself supports Node.js `>=22.22.0`.

```sh
pnpm install
pnpm build          # the plugin, and the docs site
pnpm fmt            # oxfmt (`pnpm fmt:check` to check only)
pnpm lint           # rslint
pnpm typecheck      # tsc in every package (builds the plugin first when dist/ is stale)
pnpm test           # every package's tests, one package at a time (same)
pnpm lint:package   # publint on the packed tarball
pnpm check:compat 2.3.0 1.21.0   # the packed plugin in a consumer on these @rsbuild/core and @vanilla-extract/css versions
```

CI (`.github/workflows/ci.yml`) runs the format check, lint, typecheck, tests and `lint:package`
on Linux (Node 22, 24 and 26) and on Windows, and `check:compat` on the lowest and the latest
releases of `@rsbuild/core` and `@vanilla-extract/css`. It also runs weekly and by hand.

One suite at a time:

```sh
pnpm --filter rsbuild-plugin-vanilla-extract test               # unit and build tests
pnpm --filter @rsbuild-plugin-vanilla-extract/e2e test
pnpm test:conformance                                           # UPDATE_CONFORMANCE_README=1 to refresh its README
pnpm --filter @rsbuild-plugin-vanilla-extract/integrations test
pnpm --filter @rsbuild-plugin-vanilla-extract/website test      # builds the site, checks links and translations
```

The browser tests (e2e HMR, conformance, integrations) need Chromium from Playwright:
`pnpm --filter @rsbuild-plugin-vanilla-extract/e2e exec playwright install chromium`. Without it
they skip locally; with `CI` set they fail.

### Documentation site

```sh
pnpm --filter @rsbuild-plugin-vanilla-extract/website dev    # rspress dev
pnpm --filter @rsbuild-plugin-vanilla-extract/website build  # rspress build, into website/doc_build
pnpm --filter @rsbuild-plugin-vanilla-extract/website sync   # copy the conformance tables into the site
```

Every page exists in `website/docs/en` and `website/docs/zh` with the same headings (explicit
`{#id}` anchors), code blocks and components; `website/tests/site.test.ts` checks that, builds the
site and checks every internal link and anchor of the output. Configuration snippets marked
`fixture="<fixture>/<file>"` and files included from `tests/integrations/fixtures` are built by
`tests/integrations/tests/docs.test.ts` and `migration.test.ts`.

## License

[MIT](./LICENSE), Copyright (c) 2026 YiCChi. Parts of the plugin are ported from
[vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract) (MIT, Copyright (c) 2021 SEEK),
and one pattern follows [mlly](https://github.com/unjs/mlly) (MIT); see [`THIRD_PARTY_NOTICES.md`](./packages/rsbuild-plugin-vanilla-extract/THIRD_PARTY_NOTICES.md).

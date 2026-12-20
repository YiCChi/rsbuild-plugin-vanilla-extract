# rsbuild-plugin-vanilla-extract

[![npm version](https://img.shields.io/npm/v/rsbuild-plugin-vanilla-extract)](https://www.npmjs.com/package/rsbuild-plugin-vanilla-extract)
[![npm downloads](https://img.shields.io/npm/dm/rsbuild-plugin-vanilla-extract)](https://npmcharts.com/compare/rsbuild-plugin-vanilla-extract?minimal=true)
[![CI](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/actions/workflows/ci.yml/badge.svg)](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/actions/workflows/ci.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/LICENSE)

Native [vanilla-extract](https://vanilla-extract.style) integration for [Rsbuild](https://rsbuild.rs) 2 and the Rstack ecosystem — powered by Rspack's `importModule`, with no Babel and no esbuild.

[Quick Start](#quick-start) · [Differences](#differences-from-vanilla-extractwebpack-plugin) · [Options](#options) · [Rstack Tools](#works-with-rstack) · [Known Limits](#known-limits)

## Why?

1. **Moving past Babel**: Babel adds legacy transform overhead and a sprawling dependency tree. This plugin removes Babel and esbuild completely — `@emotion/hash` is the only runtime dependency.
2. **Using the bundler's own compilation pipeline**: Instead of embedding a separate bundler inside a plugin and patching around compatibility gaps, style files evaluate natively inside Rspack via `importModule`. Your `resolve.alias`, `source.define`, tsconfig `paths`, file watching, persistent build cache, and Rsbuild's CSS pipeline apply automatically.
3. **Built for Rstack**: Designed first-class for Rsbuild, Rslib, Rstest, Rspress, Modern.js, and Storybook (`storybook-rsbuild`).

Before (`@vanilla-extract/webpack-plugin`):

```ts
// rsbuild.config.ts (before)
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';

export default defineConfig({
  plugins: [pluginReact({ reactRefreshOptions: { exclude: [/\.css\.ts$/] } })],
  splitChunks: {
    cacheGroups: {
      vanilla: {
        test: /@vanilla-extract\/webpack-plugin/,
        name: process.env.NODE_ENV === 'development' && 'vanilla',
        chunks: 'all',
      },
    },
  },
  tools: {
    cssLoader: { url: false },
    rspack: { plugins: [new VanillaExtractPlugin()] },
  },
});
```

After (`rsbuild-plugin-vanilla-extract`):

```ts
// rsbuild.config.ts (after)
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginReact(), pluginVanillaExtract()],
});
```

## Features

- **Zero Babel, zero esbuild**: Only `@emotion/hash` at runtime; no child compilers or extra bundlers.
- **Identical production class names**: Matches `@vanilla-extract/webpack-plugin` `'short'` identifiers.
- **Native Rspack compilation**: Honors `resolve.alias`, `source.define`, tsconfig `paths`, watch mode, and `performance.buildCache`.
- **Rsbuild CSS pipeline**: Output flows through Rsbuild's Lightning CSS, PostCSS, asset URL resolution, and extraction or `output.injectStyles`.
- **Automatic target handling**: `node` and `web-worker` targets emit class names without CSS unless `output.emitCss` is `true`.
- **First-party vanilla-extract packages**: `@vanilla-extract/recipes`, `@vanilla-extract/sprinkles`, and `@vanilla-extract/dynamic` work out of the box.
- **Precompiled library passthrough**: Compiled output from `@vanilla-extract/rollup-plugin` is detected automatically and left to the normal JS/CSS pipeline.
- **Rstack ecosystem support**: Works with Rsbuild, Rslib (bundle and bundleless), Rspress, Modern.js, `storybook-rsbuild`, Rstest, and Rsdoctor.

## Installation

```sh
pnpm add -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

```sh
npm install -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

```sh
yarn add -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

Requires `@rsbuild/core` `^2.3.0`, `@vanilla-extract/css` `^1.17.1` and Node.js `>=22.22.0`. `@vanilla-extract/recipes`, `@vanilla-extract/sprinkles`, and `@vanilla-extract/dynamic` need no extra setup.

## Quick Start

Register the plugin in `rsbuild.config.ts`:

```ts file="getting-started/rsbuild.config.ts"
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

Write a style file:

```ts file="getting-started/src/button.css.ts"
// src/button.css.ts
import { style } from '@vanilla-extract/css';

export const button = style({
  padding: '8px 16px',
  border: 'none',
  borderRadius: 6,
  color: 'white',
  background: 'rebeccapurple',
  ':hover': { background: 'indigo' },
});
```

Import `button` from `./button.css` in your app code. Class names look like `button_button__<hash>` in development and `<hash>` in production.

Style files are the files matching `/\.css\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/`. Register the plugin once per environment — either in top-level `plugins` or in `environments.<name>.plugins`; a second registration for the same environment is an error. Environments with `target: 'node'` or `'web-worker'` receive class names without CSS unless `output.emitCss` is `true`, keeping server and client markup aligned.

## Differences from @vanilla-extract/webpack-plugin

On the same `@vanilla-extract/css`, production class names, CSS and JavaScript are the same as `@vanilla-extract/webpack-plugin` 2.3.17 or later produces, except in the cases below. The [conformance suite](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/tests/conformance/README.md) checks this on vanilla-extract's own test fixtures.

| Case                                                           | Webpack plugin                                                       | This plugin                                       |
| -------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------- |
| Production output & `"sideEffects": false` `globalStyle()`     | Drops `globalStyle()`-only CSS                                       | Keeps it (style files are marked as side effects) |
| Style-file CSS chunk placement & cascade order                 | Moved into a `node_modules` / `vanilla` split chunk before the entry | Stays in the entry chunk in import order          |
| Style files in `[id]` or `[[id]]` directories                  | Fails (`Didn't get a result from child compiler`)                    | Builds                                            |
| Assets above inline limit without `tools.cssLoader.url: false` | Fails                                                                | Builds (`tools.cssLoader.url: false` breaks them) |
| Precompiled `@vanilla-extract/rollup-plugin` libraries         | Re-compiled, fails                                                   | Passed through to the normal JS and CSS pipeline  |
| Development debug class names                                  | Named after variable declarations (Babel)                            | Named after exports                               |

See the full comparison in [differences.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/differences.md) (including [303-file benchmark numbers](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/differences.md#performance): 2.4x–5.8x faster builds and up to 5x lower watch memory) and step-by-step instructions in [migration.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/migration.md).

## Options

| Option        | Type                                                               | Default                                           | Description                                                            |
| ------------- | ------------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------- |
| `identifiers` | `'short' \| 'debug' \| ((args: IdentifierFunctionArgs) => string)` | `'debug'` in development, `'short'` in production | Identifier naming strategy or custom naming function                   |
| `externals`   | `string \| RegExp \| Array<string \| RegExp>`                      | none                                              | Packages loaded with Node `require` instead of bundling for evaluation |
| `include`     | `Rspack.RuleSetCondition`                                          | every style file, `node_modules` included         | Rspack condition restricting which app-imported style files compile    |
| `exclude`     | `Rspack.RuleSetCondition`                                          | none                                              | Rspack condition leaving matching files to the normal JS pipeline      |

### `identifiers`

Accepts the same values as vanilla-extract's own `identifiers` option. `'short'` produces the same class names as the official plugins: the hash derives from the package name (the closest `package.json` with a `name` at or above the project root) and the style file's path relative to the root.

A custom function receives:

```ts
interface IdentifierFunctionArgs {
  hash: string; // the 'short' identifier
  debugId?: string; // an id vanilla-extract has itself: style({}, 'id'), a styleVariants key, a recipe variant
  filePath: string; // the style file, relative to the project root, posix
  packageName?: string; // '' when no package.json has a name
}
```

The returned string must match `/^[A-Z_][0-9A-Z_-]+$/i`. The function enters the persistent cache digest by its source text, so avoid reading external mutable state when `performance.buildCache` is enabled.

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({
  identifiers: ({ hash, debugId }) => (debugId ? `${debugId}_${hash}` : `ve_${hash}`),
});
```

### `externals`

Lists packages that style files load via Node's `require` during build-time evaluation instead of bundling them into the evaluation layer. Use this for native addons or packages that read files next to their own code.

- Strings match the import request exactly; `RegExp` patterns test against it.
- Requests resolve from the project root.
- Applies to evaluation only; to exclude packages from the build output, use Rsbuild's `output.externals`.

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({
  externals: ['tokens-pkg', /^@my-org\/native-/],
});
```

### `include` and `exclude`

Rspack rule conditions matched against the path of style files imported by the app.

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({
  include: /[\\/]src[\\/]/,
  exclude: /[\\/]node_modules[\\/]legacy-ui[\\/]/,
});
```

A style file outside `include` still runs with its own file scope when an evaluated style file imports it. Files matching `exclude` are treated as already-compiled output: when an evaluated style file imports one, it runs without a file scope and any relative `.css` files it imports are added to that style file's CSS (or copied to `_vanilla-extract/` in Rslib bundleless builds). Output from `@vanilla-extract/rollup-plugin` is detected automatically without `exclude`.

### Official plugin options and exports

Options of the official plugins are checked. `outputCss: false`, `emitCssInSsr: true`, and a `test` other than the default throw: use `output.emitCss` and `include` / `exclude`. Other values of these keys, `esbuildOptions`, `processCss`, `allowRuntime`, `runtime`, `unstable_mode`, and unknown keys print a warning and are ignored.

Alongside `pluginVanillaExtract`, the package exports `PLUGIN_NAME` (`'rsbuild:vanilla-extract'`) and the TypeScript types `PluginVanillaExtractOptions`, `IdentifierOption`, `IdentifierFunctionArgs`, and `LayerExternalsOption`.

## Works with Rstack

| Tool              | Configuration                                                                          |
| ----------------- | -------------------------------------------------------------------------------------- |
| Rslib             | `plugins` in `rslib.config.ts`, with `output.target: 'web'`                            |
| Rspress           | `builderConfig.plugins` in `rspress.config.ts`                                         |
| Modern.js         | `builderPlugins` in `modern.config.ts`                                                 |
| storybook-rsbuild | The project's `rsbuild.config.ts`, or `rsbuildFinal` in `.storybook/main.ts`, not both |
| Rstest            | `plugins` in `rstest.config.ts`                                                        |
| Rsdoctor          | Automatic when `RSDOCTOR=true` (optional lint rule ignore for `.css.ts`)               |

- Library builds (bundle and bundleless) with Rslib: [rslib.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/rslib.md)
- Framework setups and Rstest DOM CSS config: [integrations.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/integrations.md)

## Known Limits

- **Development class names follow exports**: Values not assigned to an export keep the file name prefix only (`card__…` instead of `card_internal__…`). Production (`'short'`) names are identical.
- **Evaluation layer rules and assets**: Modules imported by style files use the plugin's evaluation rules rather than your custom loaders. TypeScript and non-`node_modules` JS run through SWC using your config's parser, decorator, class field, and JSX settings (without SWC plugins, browser targets, or React Refresh); `node_modules` JS runs as-is; JSON loads as JSON; other imports resolve to placeholder URL strings in CSS (queries like `?react` are dropped) and `undefined` for named exports.
- **No plain CSS or top-level `await` in style files**: `import './reset.css'` inside a style file does not reach output — import plain CSS from app code instead. Top-level `await` in style files is not supported.
- **No Module Federation `shared` imports; Module Federation and UMD untested**: Style files cannot import packages configured as Module Federation `shared`. Module Federation and UMD output formats are not tested.
- **Rspack 2.3 CSS HMR**: Editing a style file reloads all stylesheets on the page, and two updates within 50 ms can fall back to a full page reload (same behavior as `@vanilla-extract/webpack-plugin` on Rspack 2.3).

For error messages and fixes, see [troubleshooting.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/troubleshooting.md).

## Contributing

See [CONTRIBUTING.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/CONTRIBUTING.md) for development setup, test commands, and release workflow, and [design.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/design.md) for architecture notes.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc) (source-available). Parts are ported from [vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract) (MIT, Copyright (c) 2021 SEEK); see [THIRD_PARTY_NOTICES.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/packages/rsbuild-plugin-vanilla-extract/THIRD_PARTY_NOTICES.md).

# rsbuild-plugin-vanilla-extract

[vanilla-extract](https://vanilla-extract.style) for [Rsbuild](https://rsbuild.rs).

`.css.ts` files are compiled and evaluated inside the same Rspack compilation
(`importModule` in a dedicated layer), so they use your aliases, `source.define`,
tsconfig paths, file watching and persistent cache, and their CSS goes through
Rsbuild's own CSS pipeline. The sole runtime dependency is `@emotion/hash`: no Babel,
no esbuild, no `@vanilla-extract/integration`, no parser, no native binary.
Production class names are the same as those of `@vanilla-extract/webpack-plugin`.

**Documentation:** the full guide (how it works, every difference from the official
plugin, troubleshooting) is a documentation site, in English and Simplified Chinese. The hosted
site is not online yet; its pages are readable in the repository:
[English](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/tree/main/website/docs/en/guide)
(start with the [introduction](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/website/docs/en/guide/introduction.mdx)),
[Simplified Chinese](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/tree/main/website/docs/zh/guide).
This README holds what you need without it.

## Install

```sh
pnpm add -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

Peer dependencies: `@rsbuild/core` `^2.3.0`, `@vanilla-extract/css` `^1.21.0`.
Node.js `^20.19.0 || >=22.12.0`. `@vanilla-extract/recipes`, `sprinkles` and
`dynamic` need no setting.

## Usage

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

```ts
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

Register the plugin once per environment: in `plugins` (every environment) or in
`environments.<name>.plugins`. A second registration for one environment is an error.
Environments with `target: 'node'` or `'web-worker'` get class names without CSS
(unless `output.emitCss: true`), like any CSS in Rsbuild; class names are the same, so
SSR and client agree.

## Options

```ts
pluginVanillaExtract({
  // 'short' | 'debug' | ((args: { hash: string; debugId?: string; filePath: string; packageName?: string }) => string)
  // Default: 'debug' in development, 'short' in production. Same meaning as vanilla-extract's.
  identifiers: 'short',
  // string | RegExp | Array<string | RegExp>: packages that style files load with Node's
  // require (resolved from the project root) instead of bundling them for evaluation,
  // e.g. packages that read files next to their own code or load native addons.
  externals: ['tokens-pkg'],
  // Rspack rule conditions on the style file's path: which style files the plugin compiles
  // where the app's modules import them (default: every `.css.ts`, `.css.js`, ... in
  // node_modules too), and which it leaves to the normal JS pipeline as compiled output.
  // Style files that an evaluated style file imports always run with their file scope,
  // unless `exclude` names them.
  include: /[\\/]src[\\/]/,
  exclude: /[\\/]node_modules[\\/]legacy-ui[\\/]/,
});
```

Options of the official plugins are checked: `outputCss`, `test` and `emitCssInSsr` throw
when the value would change the build (`outputCss: false`, a `test` other than the default
filter, `emitCssInSsr: true`; use `output.emitCss`, and `include` / `exclude`) and print a
warning otherwise; `esbuildOptions`, `processCss`, `allowRuntime`, `runtime`, `unstable_mode`
and unknown keys print a warning and are ignored.

`'short'` class names are those of the official plugins: the file scope hash is computed
from the package name (the closest `package.json` with a `name` at or above the project
root) and the path relative to the root, as they compute it.

## Rstack tools

Each of these is built through its real CLI in this repository's tests.

| Tool              | Where to register the plugin                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rsbuild           | `plugins: [pluginVanillaExtract()]` in `rsbuild.config.ts`                                                                                                                                   |
| Rspress 2         | `builderConfig: { plugins: [pluginVanillaExtract()] }` in `rspress.config.ts`                                                                                                                |
| Modern.js 3       | `builderPlugins: [pluginVanillaExtract()]` in `modern.config.ts`                                                                                                                             |
| storybook-rsbuild | the project's `rsbuild.config.ts` (the builder loads it), or `rsbuildFinal: (config) => mergeRsbuildConfig(config, { plugins: [pluginVanillaExtract()] })` in `.storybook/main.ts`; not both |
| Rstest            | `plugins: [pluginVanillaExtract()]` in `rstest.config.ts` (real class names; no CSS in the DOM unless `output.emitCss` and `output.injectStyles` are set)                                    |
| Rslib             | `plugins: [pluginVanillaExtract()]` in `rslib.config.ts`, with `output.target: 'web'` (Rslib's default `'node'` emits no CSS)                                                                |

### Rslib bundleless libraries

With `bundle: false`, each style file becomes `<name>_css.js` (not `<name>.css.js`, which
a consumer's vanilla-extract integration would compile again) plus `<name>_css.css`;
declarations keep the source name (`<name>.css.d.ts`). Expose them and list the side
effects:

```json
"exports": {
  ".": { "types": "./dist/esm/index.d.ts", "import": "./dist/esm/index.js", "require": "./dist/cjs/index.cjs" },
  "./*.css": { "types": "./dist/esm/*.css.d.ts", "import": "./dist/esm/*_css.js", "require": "./dist/cjs/*_css.cjs" },
  "./*": { "types": "./dist/esm/*.d.ts", "import": "./dist/esm/*.js", "require": "./dist/cjs/*.cjs" }
},
"sideEffects": ["*.css", "*_css.js", "*_css.cjs", "./dist/esm/index.js", "./dist/cjs/index.cjs"]
```

Node cannot import the CSS files: SSR and tests must bundle the library or stub `.css`.
With `dts` on, each `<name>_css.js` gets a `<name>_css.d.ts` shim (`.d.cts` next to `.cjs`,
`.d.mts` next to `.mjs`) that re-exports the source's declarations; for `.cjs` / `.mjs`
output, set `dts: { autoExtension: true }` so that those declarations get the matching
extension.

## Migrating from @vanilla-extract/webpack-plugin

Style files do not change and production class names stay the same (full guide:
[migration](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/website/docs/en/guide/migration.mdx)).
In the Rsbuild config:

1. replace `tools.rspack.plugins: [new VanillaExtractPlugin()]` with
   `plugins: [pluginVanillaExtract()]` (carry over `identifiers` and `externals`);
2. remove the `splitChunks.cacheGroups.vanilla` group (its HMR workaround);
3. remove `reactRefreshOptions.exclude: [/\.css\.ts$/]`;
4. remove `tools.cssLoader.url: false`: asset URLs in style files are relative to the
   source file and need css-loader (the plugin warns while it is set).

Also remove `@vanilla-extract/babel-plugin-debug-ids` / `@vanilla-extract/babel-plugin`
(and `@rsbuild/plugin-babel` if only for them).

## Caveats

- **Development class names** are named after exports, not variables (no Babel). Most are
  the same as the official plugins'; a value no export holds keeps the file name only
  (`card__…` instead of `card_internal__…`). Production names are not affected.
- **Style files run in an isolated pipeline**: modules they import are compiled by the
  plugin's own rules, not by your loaders. TypeScript and JavaScript go through SWC with the
  parser, decorator and JSX settings of your Rsbuild config (no SWC plugins, no browser
  targets); JSON is JSON; anything else is an asset: while the style file runs, its default
  export is a placeholder string (the query, such as `?react` or `?raw`, is dropped) and
  its named exports are `undefined`. `import './reset.css'` inside a style file does not
  reach the output; top-level `await` is not supported.
- **Compiled libraries**: a style file that a vanilla-extract integration already compiled
  (e.g. `dist/button.css.js` of a library built with `@vanilla-extract/rollup-plugin`, which
  imports a `.vanilla.css` file and no `@vanilla-extract/css`) goes through the normal JS
  pipeline with its CSS. Use `exclude` for compiled output the plugin does not recognize: the
  modules it names are compiled output too, also where a style file composes their classes.
- **`externals`** are resolved from the project root: in a pnpm workspace, a package that
  only a workspace library depends on must be resolvable from the app.
- **Module Federation `shared`** packages cannot be imported by style files (a build error
  names the package).
- **HMR**: with Rspack 2.3.4, each style edit reloads all stylesheets of the page, and two
  updates within 50 ms can end in a full reload (the webpack plugin behaves the same way).

## Credits

Parts of this plugin are ported from [vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract)
(MIT, Copyright (c) 2021 SEEK): the module serializer, `addFileScope`, the
grouping of CSS by file scope and `getDebugFileName`. Their notices are in
[THIRD_PARTY_NOTICES.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/packages/rsbuild-plugin-vanilla-extract/THIRD_PARTY_NOTICES.md),
which is part of the published package.

## License

[MIT](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/packages/rsbuild-plugin-vanilla-extract/LICENSE).
Changes: [CHANGELOG.md](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/packages/rsbuild-plugin-vanilla-extract/CHANGELOG.md).
Issues: [GitHub](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/issues).

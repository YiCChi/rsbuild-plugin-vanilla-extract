# Migration

Style files do not change. Production class names stay the same with the same project root and `package.json` `name`.

- [From @vanilla-extract/webpack-plugin on Rsbuild](#from-vanilla-extractwebpack-plugin-on-rsbuild)
- [From @vanilla-extract/vite-plugin](#from-vanilla-extractvite-plugin)
- [From webpack without Rsbuild](#from-webpack-without-rsbuild)
- [From @vanilla-extract/rollup-plugin to Rslib](#from-vanilla-extractrollup-plugin-to-rslib)

## From @vanilla-extract/webpack-plugin on Rsbuild

Before, the setup from [Rsbuild's CSS-in-JS guide](https://rsbuild.rs/guide/styling/css-in-js), plus `tools.cssLoader.url: false` for assets in style files:

```ts file="migration/rsbuild.webpack-plugin.config.ts"
// rsbuild.config.ts (before)
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';

export default defineConfig({
  plugins: [
    pluginReact({
      reactRefreshOptions: {
        exclude: [/\.css\.ts$/],
      },
    }),
  ],
  splitChunks: {
    cacheGroups: {
      vanilla: {
        test: /@vanilla-extract\/webpack-plugin/,
        // make sure that chunks containing modules created by @vanilla-extract/webpack-plugin have stable IDs
        // in development mode to avoid HMR issues
        name: process.env.NODE_ENV === 'development' && 'vanilla',
        chunks: 'all',
      },
    },
  },
  tools: {
    // The URLs of assets imported by style files are already final.
    cssLoader: {
      url: false,
    },
    rspack: {
      plugins: [new VanillaExtractPlugin()],
    },
  },
});
```

After:

```ts file="migration/rsbuild.config.ts"
// rsbuild.config.ts (after)
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginReact(), pluginVanillaExtract()],
});
```

A React app built with both produces identical production CSS and markup. Computed styles match as well unless a style file and a stylesheet outside `node_modules` set the same property at equal specificity when a vendor or `vanilla` split chunk forms (see step 5).

1. `pnpm add -D rsbuild-plugin-vanilla-extract`, then `pnpm remove @vanilla-extract/webpack-plugin webpack` (keep `webpack` if something else needs it).
2. Remove `@vanilla-extract/babel-plugin-debug-ids` or `@vanilla-extract/babel-plugin`, and `@rsbuild/plugin-babel` if it was there only for them.
3. Replace `new VanillaExtractPlugin()` with `pluginVanillaExtract()` in `plugins`. Remove the `splitChunks.cacheGroups.vanilla` group and the React Refresh `exclude`.
4. Remove `tools.cssLoader.url: false`. Asset URLs in style files are relative to the source file and need css-loader; the plugin warns while it is set. Use `url: { filter }` if other CSS needs some URLs left alone.
5. Check style-file rules that override a stylesheet outside `node_modules` (app plain CSS or monorepo workspace packages) at equal specificity. Because style-file CSS stays in import order instead of moving into a `node_modules` or `vanilla` split chunk loaded before the entry, overrides that previously had no effect will now apply; see [differences.md](./differences.md#css-chunking-and-cascade-order).
6. Carry over the options:

| Webpack plugin | This plugin                                                                      |
| -------------- | -------------------------------------------------------------------------------- |
| `identifiers`  | `identifiers`, same values and defaults                                          |
| `externals`    | `externals`: strings and RegExps only, resolved from the project root            |
| `outputCss`    | `output.emitCss` per environment (`outputCss: false` is an error)                |
| `test`         | `include` / `exclude`, which narrow the style files (another `test` is an error) |
| `allowRuntime` | none (a warning)                                                                 |

Development class names come from export names, so some differ (`card__…` instead of `card_internal__…`): check selectors and snapshots against [differences.md](./differences.md#debug-class-names).

## From @vanilla-extract/vite-plugin

| Vite plugin                       | This plugin                                                     |
| --------------------------------- | --------------------------------------------------------------- |
| `identifiers`                     | `identifiers`                                                   |
| `unstable_mode: 'emitCss'`        | the default (remove the option: it warns)                       |
| `unstable_mode: 'transform'`      | none: style files are evaluated at build time                   |
| `unstable_mode: 'inlineCssInDev'` | `output.injectStyles` for the dev server only (below)           |
| `unstable_pluginFilter`           | none: other plugins never apply while style files are evaluated |

```ts fixture="getting-started/rsbuild.config.ts"
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// Like `unstable_mode: 'inlineCssInDev'`: <style> tags with the dev server only.
export default defineConfig(({ command }) => ({
  plugins: [pluginVanillaExtract()],
  output: { injectStyles: command === 'dev' },
}));
```

Vite's `resolve.alias` moves to Rsbuild's `resolve.alias`; tsconfig `paths` need no plugin. A style file that imports a virtual module of another Vite plugin cannot be evaluated. Class names are verified for parity against `@vanilla-extract/webpack-plugin`, not Vite.

## From webpack without Rsbuild

Move the app to Rsbuild first with [Rsbuild's webpack guide](https://rsbuild.rs/guide/migration/webpack), leaving out `VanillaExtractPlugin` and its loader rules, then follow steps 1 to 6 above.

## From @vanilla-extract/rollup-plugin to Rslib

| Rollup                              | Rslib with this plugin                                                    |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `vanillaExtractPlugin()`            | `pluginVanillaExtract()` in `plugins`, with `output.target: 'web'`        |
| `output.preserveModules: true`      | `bundle: false`: `button_css.js` and `button_css.css` per style file      |
| `extract: { name }`                 | `bundle: true`: one `dist/index.css`                                      |
| `identifiers`                       | `identifiers`; the default is `'short'` (Rslib builds in production mode) |
| `esbuildOptions`                    | none: style files compile with the Rslib config                           |
| `cwd`, `unstable_injectFilescopes`  | none: the Rslib project root is the root                                  |
| `external: [/^@vanilla-extract\//]` | Rslib's autoExternal (`dependencies`, `peerDependencies`)                 |

The file names change: update `exports` and `sideEffects` as shown in [rslib.md](./rslib.md). Class names are not automatically compared against Rollup; if consumers rely on specific class names, compare the old and new output before publishing.

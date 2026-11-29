# rsbuild-plugin-vanilla-extract

[vanilla-extract](https://vanilla-extract.style) for [Rsbuild](https://rsbuild.rs) 2.

Style files are evaluated with Rspack's `importModule` inside the app's own compilation.
Aliases, `source.define`, tsconfig paths, file watching and the persistent cache apply to
them, and their CSS goes through Rsbuild's CSS pipeline. The only runtime dependency is
`@emotion/hash`: no Babel, no esbuild. Production class names are the same as with
`@vanilla-extract/webpack-plugin`.

## Install

```sh
pnpm add -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

Requires `@rsbuild/core` `^2.3.0`, `@vanilla-extract/css` `^1.21.0` and Node.js `>=22.22.0`.
`@vanilla-extract/recipes`, `sprinkles` and `dynamic` need no setup.

## Usage

```ts file="getting-started/rsbuild.config.ts"
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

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

Import `button` from `./button.css` in the app. The class name is `button_button__<hash>` in
development and the hash alone in production.

Style files are the files matching `/\.css\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/`. Register the
plugin once per environment, in `plugins` or in `environments.<name>.plugins`; a second
registration for the same environment is an error. Environments with `target: 'node'` or
`'web-worker'` get class names without CSS unless `output.emitCss` is `true`, so server and
client markup match.

## Options

| Option        | Type                                                               | Default                                           |
| ------------- | ------------------------------------------------------------------ | ------------------------------------------------- |
| `identifiers` | `'short' \| 'debug' \| ((args: IdentifierFunctionArgs) => string)` | `'debug'` in development, `'short'` in production |
| `externals`   | `string \| RegExp \| Array<string \| RegExp>`                      | none                                              |
| `include`     | `Rspack.RuleSetCondition`                                          | every style file, `node_modules` included         |
| `exclude`     | `Rspack.RuleSetCondition`                                          | none                                              |

`identifiers` takes the values of vanilla-extract's own option. `'short'` gives the class
names of the official plugins: the hash comes from the package name (the closest
`package.json` with a `name` at or above the project root) and the path relative to the root.
A function receives:

```ts
interface IdentifierFunctionArgs {
  hash: string; // the 'short' identifier
  debugId?: string; // an id vanilla-extract has itself: style({}, 'id'), a styleVariants key, a recipe variant
  filePath: string; // the style file, relative to the project root, posix
  packageName?: string; // '' when no package.json has a name
}
```

Its result must match `/^[A-Z_][0-9A-Z_-]+$/i`. It enters the persistent cache digest by its
source text, so it must not read outside state when `performance.buildCache` is on.

`externals` lists packages that style files load with Node's `require` while they run,
instead of having them bundled for evaluation. Use it for packages that read files next to
their own code or load native addons. A string must equal the request; a RegExp is tested
against it. They resolve from the project root. This option affects evaluation only; to keep
a package out of the build output, use Rsbuild's `output.externals`.

`include` and `exclude` are Rspack rule conditions on the path of the style files the plugin
compiles where the app imports them; the others go through the normal JS pipeline.

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({
  include: /[\\/]src[\\/]/,
  exclude: /[\\/]node_modules[\\/]legacy-ui[\\/]/,
});
```

A style file outside `include` still runs with its own file scope when an evaluated style
file imports it. The plugin treats a file matching `exclude` as output that another tool has
already compiled. When a style file imports it, it runs without a file scope, and the
relative `.css` files it imports are added to the CSS of that style file (copied to
`_vanilla-extract/` in Rslib bundleless builds). Output of
`@vanilla-extract/rollup-plugin` is detected without `exclude`.

Options of the official plugins are checked. `outputCss: false`, `emitCssInSsr: true` and a
`test` other than the default throw: use `output.emitCss` and `include` / `exclude`. Other
values of these keys, `esbuildOptions`, `processCss`, `allowRuntime`, `runtime`,
`unstable_mode` and unknown keys print a warning and are ignored.

Besides `pluginVanillaExtract`, the package exports `PLUGIN_NAME` (`'rsbuild:vanilla-extract'`)
and the types `PluginVanillaExtractOptions`, `IdentifierOption`, `IdentifierFunctionArgs` and
`LayerExternalsOption`.

## Other Rstack tools

| Tool              | Where to register the plugin                                                           |
| ----------------- | -------------------------------------------------------------------------------------- |
| Rslib             | `plugins` in `rslib.config.ts`, with `output.target: 'web'`                            |
| Rspress           | `builderConfig.plugins` in `rspress.config.ts`                                         |
| Modern.js         | `builderPlugins` in `modern.config.ts`                                                 |
| storybook-rsbuild | the project's `rsbuild.config.ts`, or `rsbuildFinal` in `.storybook/main.ts`, not both |
| Rstest            | `plugins` in `rstest.config.ts`                                                        |

Each tool is built through its CLI in this repository's tests. Configurations, and CSS in
Rstest DOM tests: [integrations](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/integrations.md).
Component libraries with Rslib, bundleless output included:
[Rslib](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/rslib.md).

## Known limits

- Development class names are named after exports, not variables. A value no export holds
  keeps the file name only (`card__…` instead of `card_internal__…`). Production names are
  not affected. All differences from the official plugin:
  [differences](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/differences.md).
- Modules that style files import are compiled by the plugin's own rules, not by your
  loaders. TypeScript, and JavaScript outside `node_modules`, go through SWC with the parser,
  decorator, class field and JSX settings of your config, without SWC plugins or browser
  targets. JavaScript in `node_modules` runs as it is. JSON is JSON.
  Anything else is an asset: while the style file runs, its default export is a placeholder
  string (the query, such as `?react`, is dropped) and its named exports are `undefined`.
- `import './reset.css'` inside a style file does not reach the output: import plain CSS
  from the app. Top-level `await` in style files is not supported.
- Style files cannot import Module Federation `shared` packages.
- With Rspack 2.3, each style edit reloads every stylesheet of the page, and two updates
  within 50 ms can end in a full reload. The webpack plugin does the same.

Moving from the webpack, Vite or Rollup plugin:
[migration](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/migration.md).
Error messages and fixes:
[troubleshooting](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/blob/main/docs/troubleshooting.md).

## License

MIT. Parts are ported from [vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract)
(MIT, Copyright (c) 2021 SEEK); their notices are in `THIRD_PARTY_NOTICES.md` in this package.

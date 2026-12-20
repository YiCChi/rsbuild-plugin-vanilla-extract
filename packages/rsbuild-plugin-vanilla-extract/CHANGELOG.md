# Changelog

## 1.0.0

### Major Changes

- Release 1.0.0. License changed from MIT to the MIT + NO CLAUDE License (MITNC-1.0).

## 0.1.6

### Patch Changes

- Lower the `@vanilla-extract/css` peer range from `^1.21.0` to `^1.17.1`, the oldest version `@vanilla-extract/webpack-plugin` 2.3.17 runs on. On `@vanilla-extract/css` before 1.21.2, development class names of nested files with dots in their name (`src/my.card.css.ts`) are now named after their exports too.

## 0.1.5

### Patch Changes

- Guard css-loader modules: true, string, and undefined auto options; warn when output.injectStyles is enabled in Rslib bundleless mode.

## 0.1.4

### Patch Changes

- Resolve each file scope's virtual CSS resource once per scope instead of per CSS rule, speeding up evaluation of large style files.

## 0.1.3

### Patch Changes

- Works with Rsdoctor (RSDOCTOR=true): style files no longer fail with "Cannot read properties of undefined (reading 'css')" when another plugin, such as Rsdoctor, copies the build's module rules.

## 0.1.2

### Patch Changes

- Rslib bundleless: a style file that imports a compiled vanilla-extract library now ships that library's CSS in the output.

## 0.1.1

### Patch Changes

- Internal cleanup: unused internal code removed. No behavior change.

## 0.1.0

First release.

- `pluginVanillaExtract()` for `@rsbuild/core` `^2.3.0` and `@vanilla-extract/css` `^1.21.0`.
  Style files are evaluated with Rspack's `importModule` in a layer of the app's compilation,
  so aliases, `source.define`, tsconfig paths, watching and the persistent cache apply. Their
  CSS goes through Rsbuild's CSS pipeline. The only runtime dependency is `@emotion/hash`.
- Production class names are the same as with `@vanilla-extract/webpack-plugin`.
  Development names come from export names.
- Options: `identifiers`, `externals` (packages loaded with Node's `require` during
  evaluation), `include` and `exclude` (Rspack rule conditions on the style file's path).
- Options of the official plugins throw when their value would change the build
  (`outputCss: false`, `emitCssInSsr: true`, a non-default `test`) and warn otherwise.
- Output of `@vanilla-extract/rollup-plugin` in `node_modules` is left to the normal JS and
  CSS pipeline, so its CSS is kept.
- Modules imported by style files compile with the parser, decorator, class field and JSX
  settings of the environment's SWC options.
- HMR with React Fast Refresh, without `splitChunks` or `reactRefreshOptions` workarounds.
- Asset URLs in style files resolve relative to the source file through css-loader.
- Node and web-worker environments get class names without CSS unless `output.emitCss`.
- Rslib bundle and bundleless mode. Bundleless output is `<name>_css.js` and
  `<name>_css.css` per style file, with `<name>_css.d.ts` / `.d.cts` / `.d.mts` declaration
  shims. Tested with Rstest, Rspress, storybook-rsbuild and Modern.js.
- Build errors for a second registration in one environment and for Module Federation
  `shared` packages imported by style files; a warning for `tools.cssLoader.url: false`.
- Windows paths.

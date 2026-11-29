# Changelog

## 0.1.0

First release.

- `pluginVanillaExtract()` for Rsbuild 2 (`@rsbuild/core` `^2.3.0`, `@vanilla-extract/css`
  `^1.21.0`). `.css.ts` files are compiled and evaluated with Rspack's `importModule` in a
  dedicated layer of the same compilation: aliases, `source.define`, tsconfig paths, file
  watching and the persistent cache apply to them, and their CSS goes through Rsbuild's CSS
  pipeline. No Babel, no esbuild, no `@vanilla-extract/integration`; the sole runtime
  dependency is `@emotion/hash`.
- Production (`'short'`) class names are the same as those of `@vanilla-extract/webpack-plugin`.
  Development (`'debug'`) class names are named after exports, without Babel.
- Options: `identifiers` (`'short'`, `'debug'` or a function) and `externals` (packages that
  style files load with Node's `require` during evaluation).
- `@vanilla-extract/recipes`, `sprinkles` and `dynamic` work without settings.
- HMR for style edits in the dev server, with React Fast Refresh; no `splitChunks` or
  `reactRefreshOptions` workarounds.
- Asset URLs (`url()`, imported images and fonts) in style files resolve relative to the
  source file through css-loader.
- Node and web-worker environments get class names without CSS (unless `output.emitCss`), so
  SSR and client agree.
- Works with Rslib (bundle mode, and bundleless mode: each style file becomes
  `<name>_css.js` plus `<name>_css.css`), Rstest, Rspress, storybook-rsbuild and Modern.js.
- The persistent cache digest includes the plugin and vanilla-extract versions, the options,
  the target and the CSS settings.
- Clear build errors for a second registration in one environment and for Module Federation
  `shared` packages imported by style files; a warning when `tools.cssLoader.url: false` is set.
- Windows paths supported.
- Checked against vanilla-extract's own fixtures and test expectations, built with this
  plugin and with `@vanilla-extract/webpack-plugin`.

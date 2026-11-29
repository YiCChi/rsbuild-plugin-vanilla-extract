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
- Options: `identifiers` (`'short'`, `'debug'` or a function), `externals` (packages that
  style files load with Node's `require` during evaluation), and `include` / `exclude`
  (Rspack rule conditions on the path: which style files the plugin compiles where the app
  imports them; what `exclude` names is compiled output, also during evaluation).
- Options of the official plugins are checked: `outputCss`, `test` and `emitCssInSsr` throw
  when the value would change the build, naming the Rsbuild setting to use instead
  (`output.emitCss`, `include` / `exclude`), and warn otherwise;
  `esbuildOptions`, `processCss`, `allowRuntime`, `runtime`, `unstable_mode` and unknown
  keys print a warning and are ignored.
- Style files that another vanilla-extract integration already compiled (a library built
  with `@vanilla-extract/rollup-plugin`, whose `dist/button.css.js` imports a `.vanilla.css`
  file) are left to the normal JS and CSS pipeline, so their CSS is kept.
- Modules that style files import are compiled with the parser, decorator, class field and
  JSX settings of the environment's SWC options (`source.decorators`, `tools.swc`), without
  SWC plugins, browser targets or React Refresh. Files that need a custom loader are assets
  there: a placeholder string as default export, the query dropped.
- `@vanilla-extract/recipes`, `sprinkles` and `dynamic` work without settings.
- HMR for style edits in the dev server, with React Fast Refresh; no `splitChunks` or
  `reactRefreshOptions` workarounds.
- Asset URLs (`url()`, imported images and fonts) in style files resolve relative to the
  source file through css-loader.
- Node and web-worker environments get class names without CSS (unless `output.emitCss`), so
  SSR and client agree.
- Works with Rslib (bundle mode, and bundleless mode: each style file becomes
  `<name>_css.js` plus `<name>_css.css`, with a `<name>_css.d.ts` / `.d.cts` / `.d.mts`
  declaration shim that keeps the default export), Rstest, Rspress, storybook-rsbuild and
  Modern.js.
- The persistent cache digest includes the plugin and vanilla-extract versions, the options,
  the target, the CSS settings and the SWC options that style files' imports inherit.
- Clear build errors for a second registration in one environment and for Module Federation
  `shared` packages imported by style files; a warning when `tools.cssLoader.url: false` is set.
- A style file that throws while it runs fails the build without leaving vanilla-extract's
  adapter set for later builds in the same process (dev server, watch mode).
- `output.cssModules.auto` never applies to vanilla-extract CSS, also when `tools.rspack`
  changes css-loader options.
- Windows paths supported.
- Checked against vanilla-extract's own fixtures and test expectations, built with this
  plugin and with `@vanilla-extract/webpack-plugin`.

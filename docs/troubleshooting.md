# Troubleshooting

## Quick reference

| Symptom / Error                                         | Cause                                                           | Section                                                                             |
| ------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pluginVanillaExtract() is registered more than once`   | Plugin registered twice for one environment                     | [Duplicate registration](#pluginvanillaextract-is-registered-more-than-once)        |
| `pluginVanillaExtract() has no ... option`              | Option from webpack/Vite/Rollup plugin or unknown key           | [Unsupported options](#pluginvanillaextract-has-no--option)                         |
| `css-loader has url: false` / missing images            | Leftover `tools.cssLoader.url: false` from webpack plugin setup | [Missing asset URLs](#css-loader-has-url-false-images-in-style-files-are-missing)   |
| `imports "<package>", which Module Federation shares`   | Style file imports a Module Federation `shared` package         | [Module Federation shared](#imports-package-which-module-federation-shares)         |
| `Top-level await is not supported in .css.ts files`     | Style file or its dependency uses top-level `await`             | [Top-level await](#top-level-await-is-not-supported-in-cssts-files)                 |
| `Styles were unable to be assigned to a file`           | Style API called outside an active file scope                   | [Missing file scope](#styles-were-unable-to-be-assigned-to-a-file)                  |
| `ENOENT` or native addon load failure in style file     | Imported package cannot be bundled into the evaluation layer    | [Evaluation externals](#a-package-fails-when-a-style-file-imports-it)               |
| `Cannot resolve "@vanilla-extract/css"`                 | `@vanilla-extract/css` is not installed in the project          | [Missing peer dependency](#cannot-resolve-vanilla-extractcss)                       |
| Compiled library loses its CSS                          | Precompiled output lacks `.vanilla.css` or runtime markers      | [Compiled library CSS](#a-compiled-library-loses-its-css)                           |
| `ERR_UNKNOWN_FILE_EXTENSION ".css"`                     | Node loads a bundleless library's `.css` imports directly       | [Node bundleless import](#err_unknown_file_extension-css-with-a-bundleless-library) |
| `<name>_css.d.cts re-exports the declarations of ...`   | Missing `dts: { autoExtension: true }` on CJS/MJS Rslib config  | [CJS declaration shims](#name_cssdcts-re-exports-the-declarations-of-)              |
| Style edit reloads all CSS or triggers full page reload | Rspack 2.3 CSS HMR timing race on rapid writes                  | [CSS HMR full reload](#a-style-edit-reloads-all-stylesheets-or-the-page)            |
| Rspack panics with `index out of bounds`                | Persistent cache restored with mismatched module rules          | [Persistent cache panic](#rspack-panics-with-index-out-of-bounds)                   |

## `pluginVanillaExtract() is registered more than once`

Two instances apply to one environment: in `plugins` and in `environments.<name>.plugins`, in both `rsbuild.config.ts` and `rsbuildFinal` of Storybook, or through a preset that adds it too. Keep one registration per environment.

## `pluginVanillaExtract() has no ... option`

An option of the official plugins, or an unknown key. `outputCss: false`, `emitCssInSsr: true`, and a non-default `test` throw; the rest warn and are ignored. A key set to `undefined` counts as not set.

| Option                                     | Use instead                                                |
| ------------------------------------------ | ---------------------------------------------------------- |
| `outputCss`, `emitCssInSsr`                | `output.emitCss` of the environment                        |
| `test`                                     | `include` / `exclude` (they narrow; they cannot add names) |
| `esbuildOptions`                           | `source.define`, `resolve.alias`, tsconfig paths           |
| `processCss`                               | `tools.postcss`, `tools.lightningcssLoader`                |
| `allowRuntime`, `runtime`, `unstable_mode` | nothing                                                    |

## `css-loader has url: false` (images in style files are missing)

`tools.cssLoader.url: false`, left from the webpack plugin setup, keeps asset URLs relative to the style file. Remove it. To leave some other URLs alone:

```ts
import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
  tools: { cssLoader: { url: { filter: (url) => !url.startsWith('/') } } },
});
```

## `imports "<package>", which Module Federation shares`

A style file, or a module it imports, imports a package in Module Federation `shared`. Shared modules cannot be loaded at build time, and Rspack 2.3 cannot limit `shared` to the output. Keep the package out of `shared`, or out of style files.

## `Top-level await is not supported in .css.ts files`

`importModule` runs a style file and its imports in one synchronous pass. Compute the values before the build (a generated or JSON file that the style file imports).

## `Styles were unable to be assigned to a file`

A style API ran without a file scope:

- a source style file matches `exclude`, so it runs as compiled output. Narrow `exclude` to compiled files;
- a plain module (not a style file) calls `style()` at its top level. Move the call into a style file.

## A package fails when a style file imports it

`ENOENT` next to the package's own files, or a native addon that fails to load: the package does not work bundled. Add it to `externals`, so that Node's `require` loads it:

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({ externals: ['tokens-pkg'] });
```

It is resolved from the project root. In a pnpm workspace, a package only a library depends on gives `Cannot find module`: add it to the app's dependencies, or hoist it.

## `Cannot resolve "@vanilla-extract/css"`

Install it in the project. The plugin resolves it from the project root, then from its own location.

## A compiled library loses its CSS

The plugin recognizes compiled style files (such as `dist/button.css.js` from `@vanilla-extract/rollup-plugin`) when they import a `.vanilla.css` file or a runtime of compiled output (`@vanilla-extract/recipes/createRuntimeFn`, `@vanilla-extract/sprinkles/createRuntimeSprinkles`), and import neither `@vanilla-extract/css` nor a style API, and call no style function such as `style()`. Output that imports its CSS under another name and uses no runtime is not recognized. Name it in `exclude`:

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({ exclude: /[\\/]node_modules[\\/]legacy-ui[\\/]/ });
```

## `ERR_UNKNOWN_FILE_EXTENSION ".css"` with a bundleless library

Node runs an Rslib bundleless library whose style modules import `.css` files. Bundle the library in the server or test build, or stub `.css` imports.

## `<name>_css.d.cts re-exports the declarations of ...`

Rslib wrote `.d.ts` declarations for `.cjs` output. Set `dts: { autoExtension: true }` on that lib config.

## A style edit reloads all stylesheets, or the page

`[HMR] Reload all CSS` after each edit, and sometimes a full reload with `Cannot set properties of null (setting 'disabled')`. Each CSS change replaces the style file's virtual CSS module; Rspack 2.3's CSS HMR reloads every stylesheet 50 ms later, and an update within those 50 ms fails into a full reload. It happens when a formatter writes a file twice, or when several style files change at once. The page shows the current styles after the reload.

## Rspack panics with `index out of bounds`

Rspack 2.3 panics when it restores a persistent cache written with more module rules than the current config has. The plugin adds what its rules depend on to the cache digest. If it still happens, delete `node_modules/.cache` and build again.

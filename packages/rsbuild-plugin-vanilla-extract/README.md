# rsbuild-plugin-vanilla-extract

[vanilla-extract](https://vanilla-extract.style) for [Rsbuild](https://rsbuild.rs).

`.css.ts` files are compiled and evaluated inside the same Rspack compilation
(`importModule` in a dedicated layer), so they use your aliases, `source.define`,
tsconfig paths, file watching and persistent cache. The sole runtime dependency
is `@emotion/hash`: no Babel, no esbuild, no `@vanilla-extract/integration`,
no parser, no native binary.

## Install

```sh
pnpm add -D rsbuild-plugin-vanilla-extract @vanilla-extract/css
```

Peer dependencies: `@rsbuild/core` `^2.3.0`, `@vanilla-extract/css` `^1.21.0`.
Node.js `^20.19.0 || >=22.12.0`.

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

export const button = style({ padding: 12 });
```

Environments are supported. CSS is emitted by the same rule as Rsbuild's own CSS
pipeline (`output.emitCss`, which defaults to `true` for `target: 'web'` and to
`false` for `node` and `web-worker`); other environments get class names without
CSS. Class names are deterministic, so SSR and client output agree.

`@vanilla-extract/css` is loaded once per environment, resolved from the project
root (or, if the project has none, from the plugin's location). Other packages a
style file imports, `@vanilla-extract/recipes` and `@vanilla-extract/sprinkles`
included, are resolved from the importing file, so workspace and library
packages can depend on them without the app doing so.

Register the plugin once per environment: in `plugins` (every environment) or in
`environments.<name>.plugins`. A second registration for the same environment is an
error, since each one would evaluate every style file.

## Options

### `identifiers`

- Type: `'short' | 'debug' | ((args: { hash: string; debugId?: string; filePath: string; packageName?: string }) => string)`
- Default: `'debug'` in development, `'short'` in production

Same meaning as vanilla-extract's `identifiers` option. `'short'` class names
are the same as those of the official plugins (same file scope hash).

```ts
pluginVanillaExtract({ identifiers: 'short' });
```

## Rstack tools

Each setup below is built and checked by `tests/integrations` of this repository
(class names in the output, CSS rules, and the rendered page in Chromium), with
Rslib 1.1.0, Rstest 0.12.6, Rspress 2.1.5, storybook-react-rsbuild 3.6.4 (Storybook
10.6.9) and Modern.js 3.13.0.

### Rslib

```ts
// rslib.config.ts
import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [{ format: 'esm', bundle: true }],
  output: { target: 'web' },
  plugins: [pluginVanillaExtract()],
});
```

- Bundle mode: the JS exports the class names; the CSS of all style files goes to
  `dist/index.css`. As for any CSS in Rslib bundle mode, the JS does not import it:
  expose it (`"exports": { "./index.css": "./dist/index.css" }`) and have consumers
  import it. Consumers do not need this plugin.
- Rslib's default `output.target` is `'node'`, where Rsbuild emits no CSS (for
  vanilla-extract and plain CSS alike). A component library sets `target: 'web'`
  (or `output.emitCss: true`).
- Packages the library lists in `dependencies` stay external in the output (Rslib's
  autoExternal), e.g. `@vanilla-extract/recipes/createRuntimeFn`; the plugin still
  bundles them to evaluate the style files.
- Rslib turns on Rspack's persistent cache. The plugin adds the target and
  `output.emitCss` to the cache digest: Rspack 2.3.4 panics ("index out of bounds")
  when it restores a cache written with more module rules than the current config has,
  which switching the target through an environment variable did.
- Bundleless mode (`bundle: false`) builds, with one `<file>.css.js` per style file,
  but its CSS is named `<file>.css.css` and the CSS of a style file that others import
  goes through an extra generated chunk. A layout like
  `@vanilla-extract/rollup-plugin`'s is planned.

### Rstest

```ts
// rstest.config.ts
import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

Tests that import style files get the real class names (debug identifiers, since
Rstest builds in development mode), in `node`, `jsdom` and `happy-dom` environments;
`@vanilla-extract/jest-transform` is not needed. Registering the plugin per project
(`projects: [{ plugins: [...] }]`) works too. Rstest externalizes `node_modules` in
the output; style files still get their imports (`@vanilla-extract/recipes`, ...)
bundled when they are evaluated.

Rstest builds tests for target `node`, so no CSS reaches the document by default, the
same as for `.css` files. For DOM tests that read computed styles, emit and inject the
CSS with a small plugin:

```ts
const injectCss = {
  name: 'inject-css',
  setup(api) {
    api.modifyEnvironmentConfig((config) => {
      config.output.emitCss = true;
      config.output.injectStyles = true;
    });
  },
};

export default defineConfig({ plugins: [pluginVanillaExtract(), injectCss] });
```

With it, theme, global and recipe CSS is in `<style>` elements and
`getComputedStyle` returns the styled values (jsdom 28 returns `var(--…)` for values
that come from a theme variable; happy-dom resolves them).

### Rspress

```ts
// rspress.config.ts
import { defineConfig } from '@rspress/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  builderConfig: { plugins: [pluginVanillaExtract()] },
});
```

Style files work in components used from MDX and in `theme/` (tested with a Layout
slot).
`rspress build` renders the pages in a node environment that emits no CSS; the HTML
carries the same class names as the client bundle, whose CSS the pages link (route
chunks bring the CSS of their components).

### storybook-rsbuild

`storybook-builder-rsbuild` (and `storybook-react-rsbuild` on top of it) loads the
project's `rsbuild.config.*`, so registering the plugin there is enough:

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({ plugins: [pluginReact(), pluginVanillaExtract()] });
```

Without such a file, add it in `.storybook/main.ts`:

```ts
import { mergeRsbuildConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default {
  framework: 'storybook-react-rsbuild',
  rsbuildFinal: (config) => mergeRsbuildConfig(config, { plugins: [pluginVanillaExtract()] }),
};
```

`storybook build` and `storybook dev` both work, with the default `react-docgen`
docgen.

### Modern.js

```ts
// modern.config.ts
import { appTools, defineConfig } from '@modern-js/app-tools';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [appTools()],
  builderPlugins: [pluginVanillaExtract()],
});
```

Works with SSR (`server: { ssr: true }`): the server bundle has the same class names
as the client and no CSS; the server-rendered HTML links the CSS of its route.

## Windows and project paths

File scopes, and with them the class name hashes, are posix paths relative to the
project root with symlinks resolved (a root reached through a symlink gives the same
class names). The plugin compares paths the way Windows does (either separator, any
drive letter or directory case). A project with the same layout and package name
gets the same class names on Windows and POSIX; a style file on another drive than
the root gets a hash of its absolute path. The CI workflow runs the unit, end-to-end,
integration and conformance tests on `windows-latest` too.

## Differences from the official plugins

### Debug class names come from exports

The official plugins run a Babel transform to pass each variable name as a
debug id. This plugin names identifiers after the export that holds them, once
the style file has run. For most exported values the result is the same;
the differences are:

| Code                                                                          | Official                                            | This plugin                                               |
| ----------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| `export const root = style(...)`                                              | `card_root__…`                                      | `card_root__…`                                            |
| `export const tone = styleVariants({ info })`                                 | `card_tone_info__…`                                 | `card_tone_info__…`                                       |
| `styleVariants({ '1/2': …, '0.5': … })`                                       | `card_width_1\/2__…` (escaped)                      | `card_width_1_2__…`, `card_width_0_5__…`                  |
| `export const [themeClass, vars] = createTheme(...)`                          | `theme_themeClass__…`                               | same; contract vars (`--color-brand__…`, `--foo__…`) kept |
| `export const accent = createVar()`                                           | `--accent__…`                                       | `--accent__…`                                             |
| `recipe` base / variant / compound                                            | `card_card__…` / `…_size_sm__…` / `…_compound_0__…` | same                                                      |
| `style({}, 'custom')`                                                         | `card_custom__…`                                    | `card_custom__…` (explicit ids are kept)                  |
| `export { root as alias }`                                                    | `card_root__…`                                      | `card_root__…`                                            |
| `const internal = style(...)` (not exported)                                  | `card_internal__…`                                  | `card__…` (file name, no variable name)                   |
| `export default style(...)`                                                   | `card_default__…`                                   | `card__…` (file name, no variable name)                   |
| `export const list = [style(...)]`                                            | `card_list__…`                                      | `card_list_0__…`                                          |
| `const color = createVar()` (not exported)                                    | `--color__…`                                        | `--…` (no name)                                           |
| `export const a = style([style(...), ...])`: the nested call                  | `card_a__…`                                         | `card__…` (file name)                                     |
| `export const reset = layer({ parent: 'lib' })`                               | `lib.card_reset__…`                                 | `lib.card__…` (file name)                                 |
| Variants of `const local = recipe(...)` (not exported)                        | `card_local_size_sm__…`                             | `card_size_sm__…` (VE's own variant id)                   |
| `recipe({ variants: { tone: { calm } } })` with `calm` a local class or theme | `card_calm__…`                                      | `card__…` (file name)                                     |
| `export const button = recipe({ variants })` (no `base`)                      | `card__…` (VE gives the base no id)                 | `card_button__…`                                          |
| `export const box = sprinkles({ ... })` used in a selector                    | `card__…`                                           | `card_box__…`                                             |

Production builds (`'short'`) are not affected. `tests/conformance` builds vanilla-extract's
own fixtures with this plugin and with `@vanilla-extract/webpack-plugin` on Rsbuild and
asserts that these rows are the only differences in development and that production
output is identical.

### Paths with template placeholders

Style files in directories such as `[id]` or `[[id]]` (Next.js dynamic routes) build.
`@vanilla-extract/webpack-plugin` 2.3.27 on Rsbuild 2.3.5 fails on them ("Didn't get a
result from child compiler"). It names its child compiler's output after the file path with
`[id]` escaped as `[\id\]`, webpack's syntax for a literal `[id]`. Rspack 2.3.4 keeps the
backslashes in the asset name, so the asset the plugin then looks up under the file path
is not there.

### Global styles in `"sideEffects": false` packages

Style files are marked as side effects, so a file that holds only `globalStyle` calls
keeps its CSS when it sits in a package that declares `"sideEffects": false`.
`@vanilla-extract/webpack-plugin` marks only its virtual CSS modules; Rspack drops such a
file and its global styles with it.

### Assets imported by style files

An asset a style file uses in CSS reaches the CSS as a relative URL to the asset's source
file, which css-loader resolves and emits like any other `url()`. Rsbuild's guide tells
users of `@vanilla-extract/webpack-plugin` to set `tools.cssLoader.url: false`; with this
plugin, leave it out (or limit it with `url.filter`): with URL handling off, those
relative URLs are not resolved. An exported asset (`export const logo = logoUrl`) becomes
an import of the asset in the compiled module.

### Style files are evaluated in an isolated pipeline

Modules imported by a `.css.ts` file are compiled by the plugin's own rules
(TypeScript/JavaScript with a minimal SWC config, JSON unchanged, everything else
as an asset URL), not by your loaders or other plugins' rules. As a result:

- an import that needs a custom loader (an `.svg` as a React component, YAML, ...)
  is treated as an asset and yields its URL;
- a plain CSS side-effect import inside a `.css.ts` file (`import './reset.css'`)
  does not reach the output. The official plugins behave the same way.

Top-level `await` is not supported in `.css.ts` files.

Externals (`output.externals`, `tools.rspack`, other plugins, `new
rspack.ExternalsPlugin(...)` in the config's plugins, Rslib's autoExternal) apply to
the output only; the evaluation bundles those packages. Externals that a plugin adds
from its `apply()` are not seen.

Module Federation `shared` (and `consumes`) cannot be limited to the output in Rspack
2.3.4. A style file that imports a shared package (directly or through a module it
imports) fails the build with an error naming the package; keep such packages out of
`shared`, or out of style files.

## How the CSS reaches Rsbuild

Each file scope's CSS becomes a virtual module that Rsbuild's CSS pipeline
(Lightning CSS, extraction, HMR) handles like any `.css` file:

```
<scope file>.vanilla.css!=!<plugin>/css-loader.js?key=<environment>&hash=<CSS hash>!<scope file>
```

The request names the CSS by a 96-bit content hash. The CSS itself stays in
memory, written by the loader of the style file before it returns the import and
read back by the virtual module. If a new process restored the style module from
the persistent cache (`performance.buildCache`) while the virtual module has to
rebuild, the virtual module evaluates the style file again instead. Because the
hash is part of the request, a cached virtual module is only reused for the same
CSS, whichever side came from the cache.

The in-memory CSS is kept per compiler and pruned after every successful
compilation to the entries that compilation's virtual modules name, so it holds
one CSS text per file scope however long a dev session runs. (In watch mode,
Rspack rebuilds the previous compilation's virtual modules before the style
modules, without `importModule`, so those entries must outlive the compilation
that wrote them; a failed compilation prunes nothing.)

Earlier versions put the whole CSS (base64, gzip above 1000 bytes) in the
request, as the official plugins do. Development builds name modules after their
request, so the CSS was repeated in every reference to the module. On a design
system fixture (7 style files, 12.3 kB of CSS; `tests/e2e`), development JS went
from 115.4 kB, 22 kB of it in 21 copies of the CSS, to 79.2 kB.

Two alternatives were rejected:

- A stable request (no hash) whose module evaluates its style file itself would
  turn style-only edits into CSS-only updates. In watch mode, Rspack rebuilds the
  module extracted by CssExtractRspackPlugin before the rest of the compilation,
  where `importModule` is not available ("Module executor stopped").
- A stable request reading the CSS from memory or from a file on disk can serve
  stale CSS: a module restored from the persistent cache, or rebuilt ahead of the
  style file, does not see the new content.

### HMR

A change to the CSS changes the hash, so the style module's code changes too
and the update goes through JavaScript HMR: React Fast Refresh handles it, plain
DOM code needs `import.meta.webpackHot.accept()` in the importing module (or the
page reloads). The browser tests in `tests/e2e` cover both, with and without a
`splitChunks` vendors group.

Because the request changes, every style edit replaces the virtual CSS module
(the old one is removed, a new one added) instead of updating it in place. With
Rspack 2.3.4 this has two visible effects in development:

- CssExtractRspackPlugin's hot code for the removed module reloads all
  stylesheets ("[HMR] Reload all CSS"): 50 ms after each style edit, every
  `<link rel="stylesheet">` of the page is fetched again, not only the one that
  changed.
- If the next update arrives within those 50 ms (saving again right after the
  page updated, a formatter that writes the file twice, a branch switch that
  touches several style files), that reload replaces the stylesheet the new
  update is about to enable, the update fails with `TypeError: Cannot set
  properties of null (setting 'disabled')` and the page reloads in full. Edits
  a person makes one at a time do not hit it.

`@vanilla-extract/webpack-plugin` on Rsbuild has the same behavior (its virtual
CSS request also changes with the CSS); plain `.css` files do not, since their
module stays the same. The cause is in Rspack's CSS HMR runtime; a report is
drafted in `docs/upstream/rspack-css-hmr-race.md` of this repository.

## Credits

Parts of this plugin are ported from [vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract)
(MIT, Copyright (c) 2021 SEEK): the module serializer, `addFileScope`, the
grouping of CSS by file scope and `getDebugFileName`. See
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

# rsbuild-plugin-vanilla-extract design

> Status: Draft v3 (first adversarial review and the external reviews of 0.1.0 and of PR #2 incorporated, §8.1); 0.1.0 release preparation complete, awaiting user review before publishing · 2026-11-29 · Based on Rsbuild 2.3.5 / Rspack 2.3.4 / @vanilla-extract/css 1.21.3 · MIT License · Repository https://github.com/YiCChi/rsbuild-plugin-vanilla-extract

## 1. Research findings

### 1.1 Current state: there is no Rstack-native vanilla-extract plugin

| Option | Status |
| --- | --- |
| Rsbuild official docs | Recommends adding `@vanilla-extract/webpack-plugin` to `tools.rspack.plugins`, with a splitChunks + HMR workaround configuration |
| npm search for `rsbuild` / `rspack` + `vanilla-extract` | No matching plugin |
| `swc-plugin-vanilla-extract` | 0.0.2, no updates since 2022; swc wasm plugins are tightly coupled to the `swc_core` version and break as soon as Rspack upgrades |
| `@sanity/vanilla-extract-integration` (2026-11) | Ports `@vanilla-extract/integration` to rolldown: debug ids injected on an oxc-shaped AST, rolldown child compilations, `node:vm` instead of `eval`. It serves only rolldown/Vite, but it proves that the integration layer can drop Babel, and it is a useful reference |

### 1.2 Where Babel comes from

All official plugins (webpack / vite / rollup / esbuild) depend on `@vanilla-extract/integration@8`, whose dependencies include:

- `@babel/core`, `@babel/plugin-syntax-typescript`, `@vanilla-extract/babel-plugin-debug-ids`: when `identOption === 'debug'` (the development default), `transform()` runs Babel once on every `.css.ts` to generate debug ids from variable names.
- `esbuild`: `compile()` uses it to bundle the `.css.ts` dependency graph (the webpack plugin does not take this path; the Vite plugin uses vite-node).
- `eval`: executes the compiled output.

Conclusion: with any official plugin, the Babel compiler ends up in the install graph; in development mode it is also on the hot path.

Note: `@vanilla-extract/css` itself depends on `@babel/runtime` through `media-query-parser` (runtime helpers only, not the compiler). This is outside this plugin's control.

### 1.3 Problems of the webpack plugin on Rspack

`@vanilla-extract/webpack-plugin` calls `createChildCompiler` + `runAsChild` once for **every** `.css.ts`, runs the output with `eval`, and then syncs the child compilation's fileDependencies back to the loader by hand. On Rspack:

- every child compilation crosses the JS ↔ Rust boundary once and rebuilds the compiler configuration, so it gets slow as the number of files grows;
- child compilations do not inherit the main compilation's rules, so the user's alias, define and swc settings do not apply;
- HMR has known issues under splitChunks (the Rsbuild docs describe a workaround).

## 2. Goals and non-goals

**Goals**

1. The plugin itself depends on none of `@babel/*`, `esbuild`, `eval`, `javascript-stringify`, and on no parser or native binary.
2. `.css.ts` files are compiled through Rspack's own module graph and `builtin:swc-loader`, inheriting alias, `source.define`, tsconfig paths, file watching and the persistent cache.
3. Dependency tracking, HMR and CSS extraction use Rsbuild's existing CSS pipeline (lightningcss, CssExtractRspackPlugin) instead of a custom implementation.
4. Support Rsbuild environments (web + node SSR), and work across the Rstack suite: Rslib (bundle and bundleless), Rstest, Rspress, storybook-rsbuild.
5. Production class names match the official plugin (same fileScope hash rule) to ease migration; development debug names match as closely as possible, with the differences documented (§4).

**Non-goals**

- No support for webpack 4/5 or Next.js.

(The first draft also listed Rslib bundleless output as a non-goal of the first version; M3a implemented it, see §6.1.)

## 3. Core design: `importModule` + layer

The Rspack loader context provides `this.importModule(request, { layer })`, which compiles and executes a module within **the same compilation**. `@rspack/core` creates a new `moduleCache = {}` on every `executeModule` (the executeModule implementation in `dist/index.js`), so executions are isolated from each other. This is the foundation of the whole design.

```
Main compilation (no layer)
  button.css.ts ──▶ loader[main]
                      │ await this.importModule('<plugin>/runtime/entry.js?ve-entry&file=button.css.ts',
                      │                         { layer: 'vanilla-extract' })
                      ▼
  ┌──────────────── layer: vanilla-extract (clean module pipeline) ─────────────────┐
  │ runtime/entry.js?ve-entry          ← the plugin's own fixed file                │
  │   ├─ entry.js?ve-setup             setAdapter(collector)                        │
  │   ├─ button.css.ts                 loader[scoped]: setFileScope + self-register │
  │   │     ├─ theme.css.ts            loader[scoped]                               │
  │   │     ├─ tokens.ts / @/alias     swc (layer-only rules)                       │
  │   │     ├─ big.png                 loader[asset] → path marker                  │
  │   │     ├─ some-lib                bundled into the layer (watched)             │
  │   │     └─ @vanilla-extract/*      externals → Node (single instance)           │
  │   └─ entry.js?ve-teardown          removeAdapter()                              │
  │ export { collector, registry, exportsNs }                                       │
  └─────────────────────────────────────────────────────────────────────────────────┘
                      │
                      ▼
  rename (identifiers 'debug', on structured data) → group by fileScope → transformCss → one per scope:
    CSS text → in-memory CSS store (css-store.ts), keyed by a hash of the CSS
    import "<scope file>.vanilla.css!=!<plugin>/css-loader.js?key=<store key>&hash=<CSS hash>!<scope file>"
  + custom serializer emits the exports (class names, recipe functions, asset imports)
                      ▼
  Rsbuild CSS rules match on matchResource(.vanilla.css) → lightningcss → extraction / HMR
```

Key points:

- **Fixed entry**: the evaluation entry is the plugin's own `runtime/entry.js`, not a user file plus a query. When the user edits a `.css.ts`, the entry module is not rebuilt as if "it changed itself" (review B2); a file also has only one module in the evaluation graph, so a circular reference cannot make it evaluate twice (review M4).
- **ESM evaluation order** guarantees `setup → user code → teardown`. `executeModule` runs the whole dependency graph synchronously, so executions never interleave. Top-level await makes the execution fail with a syntax error, which the plugin replaces with an explicit message.
- **Clean layer pipeline**: inside the layer only the plugin's own rules apply (TS with the layer's own swc configuration, JSON as is, everything else as an asset). Since the external review, the swc configuration takes the parser, decorator, class field, JSX runtime and import attribute settings from the environment's Rsbuild swc options (`swc-options.ts`), but no swc plugins, no browser targets and no React Refresh. The rules of other plugins (including the one ReactRefreshRspackPlugin inserts in `apply()`) are all wrapped in `onAfterCreateCompiler` as `oneOf: [{ issuerLayer: LAYER }, { test: runtime }, { rules: [originalRules] }]`, so they cannot enter the layer (review B3).
- **externals hold only `@vanilla-extract/*` and Node built-in modules**, resolved from the project root, so that the adapter the runtime sets and the one `style()` uses are the same instance. All other dependencies are bundled into the layer, so alias, tsconfig paths and file watching all apply (review M1, M2). `executeModule` has no `require`; it is injected with `var globalThis.__RSBUILD_VANILLA_EXTRACT__[key].require(...)`.
- **sideEffects**: `.css.ts` files in the main compilation are marked as having side effects, so a file with only `globalStyle` is not tree-shaken even in a package with `"sideEffects": false`; virtual CSS, runtime files and modules inside the layer are marked the same way.
- **The real resource of the virtual CSS is the scope's own source file**: every importer generates the same request, so it can be deduplicated; chunk grouping, cacheGroups and `url()` resolution see the user's file, not the plugin directory (review M5, M6). The request names the CSS by a content hash (the CSS itself waits in the in-memory CSS store), so the request changes when the content changes, which keeps the persistent cache safe. (The spike put the gzip + base64 CSS in the request, as the official plugins do; M1b replaced it, see §7.2.)
- **asset**: in the layer, `import img from './a.png'` yields a path marker; the main loader replaces it with a relative `url()` in the CSS and with a real `import` in the JS exports, handled by Rsbuild's asset rules (inlined or emitted as a file).

### 3.1 Spike v2 verification (`docs/spike/verify.mjs`, 53/53 passing)

The spike (`docs/spike/`: the plugin as `.mjs` files and `verify.mjs`) was removed from the tree after 0.1.0, since its cases live in `tests/e2e` and `tests/conformance` and its own lockfile only fed dependency alerts. Read it in the M0 commit: `git show f718207 --stat`, `git show f718207:docs/spike/verify.mjs` (M1a, `05314b5`, last touched it). Each review finding had a case; `node verify.mjs` ran them all at once:

| Case | What it verifies |
| --- | --- |
| basic-prod | short ids, recipe serialization, cross-file deduplication, plugin code does not reference integration/babel/esbuild |
| names-dev | every naming rule of §4, and every class name referenced from JS exists in the CSS |
| side-effects-false | 5/5 builds pass under `"sideEffects": false`; files with only `globalStyle` are not dropped |
| watch | editing the `.css.ts` itself, editing an imported `.css.ts`, editing plain ts, breaking a file and fixing it again |
| react-dev | `rsbuild dev` + plugin-react: compilation, the CSS served, rebuild after an edit |
| layer-fence | third-party rules inserted at configuration time and during `apply()` cannot enter the layer (tripwire loader) |
| alias | `resolve.alias` and tsconfig paths apply during evaluation |
| node-modules-lib | a library that publishes VE source: the CSS exists, appears only once, and is not lost after editing an importer |
| vendors-cachegroup | a `/node_modules/` cacheGroup does not swallow VE's CSS |
| assets | an image above the inline limit, a small inlined image, an image URL exported from JS |
| tla | top-level await gives an explicit error |
| build-cache | persistent cache: cold/warm builds, dependency changes, plugin option changes (cacheDigest) |
| circular | a circular reference through a barrel: builds, no duplicated rules |
| ssr-environments | web + node environments: same class names, node emits no CSS |

Mutation checks: removing the fence makes layer-fence fail; removing the `sideEffects` of `.css.ts` in the main compilation makes side-effects-false fail. We also found that v2 no longer panics even with all sideEffects rules removed: review B1 was triggered by the old entry attached to the user file, which the fixed entry eliminated. The layer's sideEffects rules are kept as a defense.

Since M1, these cases live in `tests/e2e` (Rstest + Playwright). M2a added `tests/conformance`: upstream's (995d1e8) 9 e2e fixtures, 10 compiler fixtures (`vite-config` without `plugin.css.ts`, which depends on the Vite plugin), 2 asset variants and 5 supplemental fixtures of this repository (`supplemental/`), each built on Rsbuild 2.3.5 with this plugin and with `@vanilla-extract/webpack-plugin` 2.3.27, comparing export values, DOM, CSS (including raw builds with Lightning CSS and minification turned off: rule counts, duplicated rules), production JS bytes, the CSS imports of each style module and screenshots, and checking against upstream's CSS snapshots and the inline snapshots of the compiler tests. Result: in production, class names, DOM, CSS and JS are byte-for-byte identical to the official plugin (two documented exceptions); development-mode builds differ only in the debug-name differences listed in the README (each one asserted). After review, two plugin bugs were fixed: the serializer lost nested shared references and circular references (it now produces the same output as javascript-stringify with `references: true`, which makes the production JS of sprinkles identical to the official plugin's), and CommonJS style files got an extra `export default`. On Rspack, the official plugin cannot build `template-string-paths` (an `[id]` directory) or file assets without `tools.cssLoader.url: false`; this plugin builds both. The result tables are in `tests/conformance/README.md`.

## 4. Debug names without a parser: renaming by export name after execution

### 4.1 Decision

No debug id injection, and no parser of any kind. After a `.css.ts` has executed, the variable segment of the debug class names is filled in from the **export names**. This is a deliberate deviation from the official behavior: the official plugin also covers unexported local variables; in exchange, we get zero parsing dependencies.

| identifiers | Approach |
| --- | --- |
| `short` (production default) | only wraps `setFileScope`; no parsing, no renaming |
| `debug` (development default) | execute → rename by export name; no parsing |

Rejected options: oxc-parser injects on the AST just like Babel, only implemented in Rust; swc wasm plugins are locked to the swc_core version built into Rspack; a native Rspack plugin (`createNativePlugin`) requires users to replace the whole `@rspack/binding`; writing our own napi package amounts to maintaining our own parser.

### 4.2 How it works

A VE identifier has the structure `[prefix__]<fileScopeHash><refCount>` (with a leading `_` when it starts with a digit), where fileScopeHash = `hash(packageName + filePath)`. So the hash segment of an identifier tells which file it belongs to.

1. Every scoped module in the evaluation graph registers itself at its end: `import * as self from <self>; register(filePath, declaredNames, self)`. The registry lives inside the layer and is new for every execution. `declaredNames` takes the declaration order of `export const/let/function/class` with a regular expression; it is only an ordering hint, not parsing.
2. The main loader walks the exports of each file and builds `old token → new token`:
   - for a string, take the first token (VE puts the class itself first in a composed class name), strip the quotes for `fontFace`, and name it by its export path;
   - for a recipe, read the arguments of `__recipe__` / `__function_serializer__`: base class `card_card`, variant `card_card_size_sm`, compound variant `card_card_compound_0`;
   - when a debugId already exists: if it is a suffix of the export path (a styleVariants key, a recipe variant name), complete it to the full path; otherwise keep it (an explicit `style({}, 'custom')`, the contract path of createTheme `--color-brand__`);
   - when one value has several export names, the one declared first wins (`export { root as alias }` is still named `root`).
3. The replacement is applied to VE's structured CSS object (selectors, values, keys), `localClassNames`, the composed class lists and the export values, and **only then** handed to `transformCss` for escaping (review B4). CSS and JS use the same renaming result, so one side can never be escaped while the other is not.
4. The mapping depends only on "the defining file's own exports", not on the entry it was evaluated from. The same dependency file evaluated from different entries yields the same CSS and the same request, so it can be deduplicated; the web and node environments match too.

### 4.3 Spike measurements (dev, the `names-dev` case)

| Code | Official (babel) | This design |
| --- | --- | --- |
| `export const root = style(...)` | `my_card_root__…` | `my_card_root__…` ✅ |
| `export const [themeClass, vars] = createTheme(...)` | `theme_themeClass__…` | ✅ same, contract variable `--color-brand__…` kept |
| `export const tone = styleVariants({ info })` | `my_card_tone_info__…` | ✅ |
| `styleVariants({ '1/2': …, '0.5': … })` | `my_card_width_1\/2__…` (escaped) | `my_card_width_1_2__…`, `my_card_width_0_5__…` ⚠️ different but cleaner |
| `export const accent = createVar()` | `--accent__…` | ✅ (also works when the hash starts with a letter) |
| `keyframes` / `fontFace` | `my_card_spin__…` / `my_card_font__…` | ✅ |
| `recipe` base class / variant / compound variant | `card_card__…` / `…_size_sm__…` / `…_compound_0__…` | ✅ |
| `style({}, 'custom')` explicit debugId | `my_card_custom__…` | ✅ kept |
| `export { root as alias }` | depends on the declaration | ✅ uses `root` |
| unexported `const internal = style(...)` | `my_card_internal__…` | ⚠️ `my_card__…`, file name only |
| `export default style(...)` | implementation-dependent | ⚠️ `my_card__…`, file name only |

Fallback: if users report that local variable names matter, an optional `debugIds: 'ast'` can be added that lazy-loads oxc-parser as an optional peer, without affecting the default install size.

## 5. Plugin API and Rsbuild integration

```ts
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

pluginVanillaExtract({
  // 'short' | 'debug' | ({ hash, debugId, filePath, packageName }) => string
  identifiers?: IdentifierOption; // default dev: 'debug', prod: 'short'
});
```

The first draft exposed only `identifiers`. The `inline` option of the v1 draft (controlling which dependencies are externalized) is dropped: the review showed that "externalizing node_modules" loses CSS and breaks watching, so bundling by default is the only correct behavior. 0.1.0 has four options: `identifiers`; `externals` (M3b: packages loaded with Node's `require` during evaluation); `include` / `exclude` (external review: Rspack rule conditions on the style file's path). Option keys are checked: `outputCss`, `test` and `emitCssInSsr` of the official plugins throw when their value would change what is built (and warn otherwise), their other options and unknown keys print a warning, each message naming the Rsbuild setting that does the job.

Integration points:

- `api.modifyRspackConfig`: inserts the plugin's rules (`enforce: 'pre'`, to get the TS source before swc), the layer-only pipeline and externals (a second handler with `order: 'post'`: the plugin's own externals go first, other externals are wrapped as `byLayer` and kept out of the layer, see §6); computes `identifiers`, `outputCss` and the store key per environment (first `hash(rootPath + environment.name)`; now a hash of the package name, the environment and what changes evaluation, see §6.1 and §8.1).
- `api.onAfterCreateCompiler`: wraps all third-party rules in the layer isolation (§3). It must happen here, because some plugins insert rules only in `apply()`.
- `api.modifyRsbuildConfig`: when `performance.buildCache` is enabled, writes the plugin version, the VE version and the plugin options into `cacheDigest`.
- environments: when the target is `node` and `output.emitCss !== true`, no CSS imports are generated, only the exports are kept. Class names are deterministic hashes, so SSR and the client match.
- `api.transform`: not used. It does not give the full control the `issuerLayer` branch needs, and the loader order has to fit the layer pipeline; a raw loader is more direct.
- The package name is `rsbuild-plugin-vanilla-extract` (`@rsbuild/plugin-*` is reserved for official plugins).

Dependencies:

| Package | Role | Notes |
| --- | --- | --- |
| `@vanilla-extract/css` | peer | users install it anyway |
| `@emotion/hash` `^0.9.0` | computes the fileScope hash (to tell which file a token belongs to when renaming) and generates aliases for serialized imports | ~10 KB, with no dependencies of its own; the same version range as `@vanilla-extract/css`, so package managers reuse one copy; the hash algorithm must match VE's, so we do not port it ourselves |

Built-in replacements in the plugin (in `packages/rsbuild-plugin-vanilla-extract/src/`; the spike had them as `.mjs` files under `docs/spike/plugin/`): `file-scope.ts` replaces `addFileScope` (without mlly or dedent), `serialize.ts` replaces `serializeVanillaModule` (without javascript-stringify; it covers the values VE allows, export reuse and topological ordering, and reports "Invalid export" for other types). The CSS does not travel in the request (the spike kept the official gzip + base64url scheme): `css-store.ts` holds it in memory, and the virtual request carries `?key=<store key>&hash=<CSS hash>`.

## 6. Rstack ecosystem

| Tool | How | Status |
| --- | --- | --- |
| Rsbuild / Rspress / Modern.js / storybook-rsbuild | used directly as an Rsbuild plugin | verified in M2b: Rspress 2.1.5 (SSG + dev), storybook-react-rsbuild 3.6.4 (build + dev, registered in `rsbuild.config` or `rsbuildFinal`), Modern.js 3.13.0 (SSR) |
| Rslib bundle mode | used directly | verified in M2b (Rslib 1.1.0, `target: 'web'`; the default `target: 'node'` emits no CSS, the same as plain CSS) |
| Rslib bundleless | each `.css.ts` emits `<name>_css.js` + `<name>_css.css`, detected automatically, no option needed (§6.1) | verified in M3a (Rslib 1.1.0; the naming difference of 1.0.5 verified with the review's reproduction): ESM + CJS, dts, `redirect`, web / node, debug / short, assets, `cssModules.auto`, persistent cache; computed styles in Chromium for an Rsbuild app and plain Rspack; consumers running a VE integration (this plugin, Vite + official, webpack + official); `themed` matches the official plugin and bundle mode in exports and CSS |
| Rstest | Rstest consumes Rsbuild plugins, so tests get the real class names, replacing `@vanilla-extract/jest-transform` | verified in M2b (Rstest 0.12.6, node / jsdom / happy-dom). Rstest builds with `target: 'node'` and does not put CSS into the DOM by default; turn on `output.emitCss` + `injectStyles` when computed styles are needed |

`tests/integrations` runs the real CLI of each tool, asserts the class names and CSS rules in the output, and checks computed styles in Chromium. M2b found and fixed two plugin bugs here:

- **Foreign externals got into the evaluation layer**: Rslib's autoExternal (packages in `dependencies`) and Rstest's externals for `node_modules` also applied inside the layer, so evaluation failed with `__rspack_external__… is not defined` when a `.css.ts` imported `@vanilla-extract/recipes`. Now the plugin processes the final Rspack configuration in `onBeforeCreateCompiler` (`order: 'post'`, after `tools.rspack` and other plugins): the plugin's own externals (subpaths of `@vanilla-extract/css` and Node built-in modules) are a native `byLayer` table that applies only to the layer; among the other externals, strings are merged into one native table, request tables stay native, and adjacent RegExps / functions are merged into one function (inactive inside the layer); a `new rspack.ExternalsPlugin(...)` in the configuration is handled the same way. The first version wrapped each item in its own `byLayer` function, so Rspack called into JS once per request and per item: the review measured a 4000-module Rslib library at 0.95 s → 25 s for web and 0.89 s → 51 s for node; now 1.0 s / 0.94 s (0.54 s / 0.51 s without the plugin; what remains is the one function merged from Rslib's 61 RegExps). Unit tests assert that string and request-table externals are still native items after the transformation, and that Rslib-shaped input yields at most one function.
- **Module Federation `shared`**: the ConsumeSharedPlugin of Rspack 2.3.4 cannot be restricted by layer, so shared packages inside the layer became consume-shared modules; `importModule` executes them without a share scope, and styles got `undefined` (wrong CSS without an error) or an unrelated TypeError later. Now the plugin throws in `compilation.hooks.executeModule` when it meets a consume-shared module, naming the package.
- **Duplicate registration**: when the same environment registered the plugin twice (twice in `plugins`, or globally plus in `environments.<name>.plugins`), both main loaders ran and the later one won. Now this is an error.
- **The way the project root is written affected the hash**: a root directory reached through a symlink (`cwd` is the link) turned the file scope into `../real/src/...` and changed the class names. Now the root goes through `realpath` first (the JS implementation: on Windows, the native one expands 8.3 short names, which Rspack's resolver does not).
- **Rspack panic when the persistent cache switches target**: Rsbuild's cache version does not include the target, so when the target is switched through an environment variable (with the configuration file unchanged), Rspack 2.3.4 restores from an old cache with more rules, reports `index out of bounds` and hangs for about 10 seconds, every time from then on (a minimal reproduction without the plugin is in `docs/upstream/rspack-cache-rule-count-panic.md`, a draft issue that has not been filed upstream). The plugin's rule count varies with the target, so node → web on Rslib always triggers it. The plugin now writes the target and `output.emitCss` into the `cacheDigest` of each environment (the plugin version and options used to be written in `modifyRsbuildConfig`; this moved to `modifyEnvironmentConfig`, where the target is first known).
- **With one plugin instance per environment, the instances fenced off each other's rules**: under `environments.<name>.plugins` (which is how Rstest's projects register plugins), every instance sees the compilers of all environments, so `onAfterCreateCompiler` also wrapped the other instance's runtime rules in the isolation layer, and the evaluation entry was not generated (`registry is not iterable`). Now all instances share one set of "own rules".

### 6.1 Rslib bundleless (M3a)

Output shape (`outBase` mirrored into `dist/`):

```
src/theme/theme.css.ts    → dist/theme/theme_css.js     import "./theme_css.css"; exports
                            dist/theme/theme_css.css    theme's own CSS
                            dist/theme/theme.css.d.ts   types (keeps the source file name)
src/button/button.css.ts  → dist/button/button_css.js   import "../theme/theme_css.css"; import "./button_css.css"; exports
                            dist/button/button_css.css  button's own CSS
outside/base.css.ts       → dist/_vanilla-extract/base-<hash>_css.css (no entry of its own)
```

- **The JS is named `<name>_css.js`, not `<name>.css.js`** (review B1): every VE integration (this plugin, the official Vite / webpack plugins) matches style files with `/\.css\.(js|cjs|mjs|jsx|ts|tsx)$/`, and none excludes `node_modules`. The `x.css.js` output of the upstream rollup plugin has the same problem: the consumer's VE plugin compiles it again, recipes fail with `Invalid export`, and the CSS of plain styles is lost entirely without an error. The renaming happens on `output.filename` (entries whose chunk name ends in `.css` become `_css`); the imports of importers are redirected by Rslib's bundleless externals, and the plugin wraps their return value: a result that ends in `.css(.js)` and does not resolve to a CSS file becomes `_css(.js)`, also with `redirect.js.extension: false`. `.d.ts` files are not renamed: TypeScript resolves `./button.css.js` to `button.css.d.ts`, which does not match the runtime file name, but each side is consistent on its own.
- **Detection**: if the environment has Rslib's `rsbuild:lib-css` plugin, it is bundleless (the JS renaming does not depend on CSS output); when CSS is emitted, the `rootDir` option of Rslib's `libCssExtractLoader` in the CSS rules is `outBase`. A warning is logged when the build is bundleless, emits CSS and has no `injectStyles`, yet the loader cannot be found. The cache digest gets `bundleless=` and `injectStyles=`.
- **Each scope's CSS is emitted once, at a path determined only by the scope** (review M2, M3): when the style file that defines it is an entry of this compilation (read from the compiler's `entry` option; Rslib provides a function that scans a glob, called once per compilation), it is the `_css.css` next to that file; otherwise (outside `outBase`, excluded from the entries, a manual `setFileScope`) it is `_vanilla-extract/<name>-<hash>_css.css`, and every style file that uses it emits a file with the same name and content (Rspack accepts the same name with the same content) instead of merging it into its own CSS. A style file imports the CSS file of each scope in the scope order obtained from evaluation, skipping scopes with empty CSS, so the cascade order matches bundle mode. Each scope a style file emits itself is a virtual CSS module whose resource is that style file (no module is shared between entries; otherwise Rspack would split out a chunk).
- **Still through the Rsbuild CSS pipeline**: virtual CSS modules are extracted by `libCssExtractLoader`, which names the file after the resource path and returns a stub module that imports that file. The plugin adds an `enforce: 'post'` rule (`lib-css.ts`) whose loader pitches before it and wraps `emitFile` through the shared loader context: the files the extract loader emits while this module builds belong to this module, the CSS goes to the path above, the `.map` follows, and `sourceMappingURL` is updated to match (review M4: matched by module, not by a predicted file name; Rslib 1.0.5 names `app.ts-old/x.css.ts` as `app..css-old/x.css.ts`). The normal phase replaces the stub with `export {}`; it throws when the stub imported a file that was not intercepted, and adds an empty file when the stub imported nothing (empty CSS).
- **The CSS imports of style modules are externalized by the plugin itself** (placed before Rslib's externals), bypassing Rslib's handling of CSS: when `output.cssModules.auto` matches `.css`, Rslib rewrites them to `.js`.
- **`cssModules.auto` does not apply to VE's CSS** (review M1, also in bundle mode): css-loader tests `auto` against the module's matchResource, and both the virtual CSS and the extracted modules are named `<file>.vanilla.css`. The plugin wraps the `modules.auto` (RegExp / function) of every css-loader to exclude `.vanilla.css` and `_css.css`.
- **Assets**: both extract loaders (Rspack's `.rspack[javascript/auto]!=!`, Rslib's `.webpack[...]!=!`) name the extracted module after `<resource path>`; when the resource is a `.css.ts`, the issuer of `url()` is a JS file, which hits the asset rule Rslib sets for JS (`importMode: 'preserve'`), and execution fails with `__rspack_asset_… is not defined`. The same loader renames the extracted module to `<resource path>.vanilla.css.rspack[...]`, so the issuer becomes CSS. This problem also exists in Rslib bundle mode, so the rule is added whenever Rslib's `rsbuild:lib-asset` plugin is present; plain Rsbuild projects do not get it.
- **Second review**: the source map of a shared scope file has its `sources` rewritten to the scope's source file (several importers emit a map with the same name and content); a `<name>_css.d.ts` shim (`export * from './<name>.css.js'`) and the `"./*.css"` exports mapping recommended in the README type-check under `bundler` / `node16` / `nodenext`; the `output.filename` renaming moved to `onBeforeCreateCompiler` (after `tools.rspack`), and the results of RegExp externals are renamed too; colliding candidate files are registered as missing dependencies (the error also appears with a warm cache); the store key became package name + environment + identifiers (the path is added only when another root in the same process used the same key), and the bundleless main loader returns a source map that points to the source file, so the output does not depend on the checkout path (six sibling directories are byte-for-byte identical, maps included); `ReplaceSource` keeps the CJS map; style files under a symlinked directory are emitted at the path the entry gives (the entry table maps real path → entry path, and the CSS output path is written into the virtual request as `out`).
- **Output check and cleanup** (`libOutputPlugin`): at the REPORT stage of `processAssets`, it checks that every `_css.css` a style module imports was emitted, and fails the build otherwise; at the OPTIMIZE stage, it removes the requests of virtual modules from the `CONCATENATED MODULE` comments in the CJS output (they contain the plugin path and a key computed from the project's absolute path), so the output does not depend on the checkout path. A name collision between a source file and an output (`button_css.css` next to `button.css.ts`) is an error.
- **Consumers**: they only need to handle CSS imports in JS. `sideEffects` must list the CSS files, `*_css.js` / `*_css.cjs`, and the modules that import style files only for their side effects (usually the entries): consumers skip a module that is marked side-effect free and whose exports are unused, together with its own side-effect imports. When Node runs the output directly, `.css` cannot be imported; bundle it or stub it.

Verification: plugin unit tests (naming, detection, the entry set, scope ownership, externals rewriting, loader renaming / stub / errors, the output check, the `cssModules.auto` wrapper), build tests (Rslib JS API: bundle / bundleless with assets, `cssModules.auto: /\.css$/` in both modes); `tests/integrations/tests/rslib-bundleless.test.ts` (the output tree and renaming, import rewriting, the CSS import order of each style module, each rule appearing only once, no build paths in the output, ESM / CJS consistency, dts that lets the consumer's `tsc` pass, computed styles in Chromium for an Rsbuild app and plain Rspack (including cascade conflicts across files), missing `sideEffects` entries, class names and CSS matching bundle mode, debug names and CSS source maps, `redirect` + minification + banner, node / `emitCss`, style files outside `outBase` and excluded from the entries (with assets and cascade), the name-collision error, the warm cache when switching bundle ↔ bundleless, the persistent cache, consumers running a VE integration: Rsbuild + this plugin, Vite 8 + the official plugin, webpack 5 + the official plugin, a recipe library and a plain style library, with all library rules present); `tests/conformance/tests/bundleless.test.ts` (`themed`). The review's 16 mutations and the 6 new ones, mapped onto the new code, each make at least one case fail (the original m16, "merge into its own CSS", no longer exists; it was replaced by a mutation of the interception by file name).

## 7. Risks and open items

1. **No `require` in `executeModule`**: externals of type `node-commonjs` / `commonjs` fail with `require is not defined` during evaluation; it is now injected through globalThis. This could be raised as a feature request with Rspack.
2. **Request length** (solved in M1b): in the spike, the named module id carried the whole base64 CSS in dev (the review measured 776 bytes of CSS repeated 5 times in the dev output). Now the request carries a content hash and the CSS waits in the in-memory CSS store; a style module restored from the persistent cache in a new process (empty store) evaluates its style file again.
3. **Renaming depends on VE internals**: the identifier format, the `__recipe__` field and the `getDebugFileName` rules are not public API. The peer range is `^1.21.0`, not pinned: pinning would block VE patch releases for every user. Instead, `tests/conformance` asserts every dev name difference and the rename tests cover the identifier format, so if VE or the official plugin changes behavior after an upgrade, the tests fail; the compat job of CI (`.github/workflows/ci.yml`, also weekly) builds a consumer of the packed plugin on the lowest and the latest releases of VE and Rsbuild.
4. **Side effects of the layer isolation**: user-defined loaders do not run inside the layer. When a `.css.ts` imports files that need a loader, such as `.svg` components or yaml, they are treated as assets: during evaluation the default export is the asset marker string (the query, `?react` / `?raw`, is dropped), named imports are `undefined`, and an exported marker becomes an import of the file without the query in the main compilation. A plain CSS side-effect import such as `import './reset.css'` in a `.css.ts` does not reach the output either (the official plugin behaves the same). This needs to be documented.
5. **Multiple copies of `@vanilla-extract/css`**: externals are resolved from the project root. If a library and an app in a monorepo use two incompatible VE versions, the library's `style()` goes to the copy at the root. The official plugin has the same problem.
6. **Verification scope**: browser HMR is verified in M1 by the Playwright cases of `tests/e2e`; output consistency with the official plugin is verified in M2a by `tests/conformance` (covering only the production and development modes of `rsbuild build`, not the dev server); the Rstack tools are verified in M2b by `tests/integrations` (§6).
7. **bundleless depends on Rslib internals** (§6.1): the `rsbuild:lib-css` / `rsbuild:lib-asset` plugin names, the file name and `rootDir` option of `libCssExtractLoader`, the `!=!` request format of the two extract loaders, their sharing of the loader context with the preceding loader (so `emitFile` and `importModule` can be wrapped), the shape of the return value of Rslib's bundleless externals, and the `entry` option being a function. If Rslib changes any of these, the bundleless cases of `tests/integrations`, the plugin's Rslib build tests or the output check fail. A third-party loader that wraps `emitFile` again before the extract loader to rename files makes the output check report an error (not silently). Not verified: automated tests of `rslib build --watch` (editing and adding files verified by hand; deleting / renaming leaves the old files behind, the same as Rslib's behavior for JS), `output.injectStyles` (builds; the CSS of shared style files is injected through the generated chunk), the UMD / MF formats, the new cases on Windows.
8. **Windows**: path comparison now follows Windows semantics (both separators, case-insensitive drive letters and directories, the `\\?\` prefix), and rule conditions use regular expressions generated by `pathPattern` instead of string prefixes; cross-drive assets keep absolute paths in the CSS. Unit tests with `path.win32` cover these branches. Measured in WSL with the Windows build of Node 24.18: the plugin's unit tests (except the build tests that need junctions) all pass; the same fixture (theme, recipe, globalStyle, image asset) builds to byte-for-byte identical CSS on Windows and Linux in production / development, also with a lowercase drive letter in the cwd (the measurements found no case where the old string comparison went wrong, so this part of the change is defensive). The fixtures of the build tests need junctions, which the network drives that WSL maps do not support, so those tests did not run on Windows. CI has a `windows-latest` job (fixtures in `RUNNER_TEMP`, on the same drive as the checkout), but it has not run on GitHub yet.

## 8. Review record

Findings of the first adversarial review (a Fable subagent, with its experiment directories in the scratchpad) and how they were handled:

| ID | Issue | Resolution |
| --- | --- | --- |
| B1 | Rspack panics with `"sideEffects": false` | the root cause was the old entry attached to the user file; it disappeared with the fixed entry; sideEffects rules added as a defense |
| B2 | in watch mode, editing a `.css.ts` makes the rebuild fail with no way to recover | fixed entry `runtime/entry.js` |
| B3 | plugin-react's react-refresh enters the layer | layer-only pipeline + isolation in `onAfterCreateCompiler` |
| B4 | renaming on the CSS text makes CSS and JS class names inconsistent | renaming moved to the structured data, before `transformCss` |
| M1 | externals break alias; the claim "same as the official plugin" was wrong | externalize only `@vanilla-extract/*` and Node built-in modules |
| M2 | an externalized library executes only once, its CSS is lost, and its edits are not watched | same as above; libraries are bundled into the layer |
| M3 | §7.3 was wrong (TLA does not interleave; bundling VE into the layer needs the node condition) | TLA gives an explicit error; VE stays externalized |
| M4 | a circular reference through a barrel makes the entry file evaluate twice | with the fixed entry, a file has only one module |
| M5 | an image above the inline limit breaks the web build | asset marker + restoration in the main compilation |
| M6 | virtual CSS is swallowed by a `/node_modules/` cacheGroup | the real resource is now the scope's source file |
| minor | createVar detection, explicit debugId, alias order, fontFace, cacheDigest | all fixed, see §4, §5 |

### 8.1 External review of 0.1.0

An external review of PR #1 (HEAD `ef535bc`, before the npm release), with reproductions. Section numbers are the review's. The fixes are one commit on `fix/review-findings`; 0.1.0 was not published before them, so its CHANGELOG entry includes them.

| ID | Issue | Resolution |
| --- | --- | --- |
| 2.1 (high) | a style file (or a module it imports, or the layer guard) that throws between `?ve-setup` and `?ve-teardown` leaves its collector on `@vanilla-extract/css/adapter`'s process-wide stack, in every failed dev rebuild | `?ve-setup` / `?ve-teardown` count the pushes in the store entry; `evaluateStyleFile` pops what is left in `finally` (nothing when the setup never ran). `tests/adapter-stack.test.ts`; e2e watch case "throw while a .css.ts runs, fix it again" |
| 2.2 (high) | Rslib CJS bundleless: the entry is a `ConcatenatedModule` without `resource`, so `<name>_css.d.cts` lost `export { default }`; the default-export check ran a regex on unstripped source | `moduleResource` falls back to the root module; default exports detected with the lexer. `tests/integrations/tests/rslib-dts.test.ts` (ESM and CJS, three ways to write a default export, `node16` / `nodenext` consumers) |
| 2.3 | debug names lost for style files whose name starts with a digit (`2xl.css.ts` gave `_2xl__…`) | the rename map strips and re-applies VE's `normalizeIdentifier` underscore |
| 2.4 | the comment/string stripper lost sync in template expressions (`${ "}" }`), on regex vs division and on line continuations, which could make an ESM file look CommonJS; `declaredExportNames` ran on raw source and missed `export const a = …, b = …` | a lexer with a state stack (template expressions, regex vs division, line continuations), used by every syntax check; several declarators per `export const` |
| 2.5 | serializer: an own `"__proto__"` key set the prototype; trailing holes of sparse arrays were lost | computed `["__proto__"]` keys and paths; holes kept. The two side risks of 2.5 (bare `createVar()` tokens replaced as text; a CommonJS module that exports a function keeps only its own properties) are not changed: a bare token is the file's own scope hash plus a counter, which other CSS text is unlikely to contain; the second waits for a real case |
| 2.6 | CJS output kept the virtual request (absolute paths, store key) in `CONCATENATED MODULE` comments when a path has spaces | the pattern matches to the end of the line |
| 2.7.1 | `guardCssModules` ran in `modifyRspackConfig`, before `tools.rspack` | moved to `onBeforeCreateCompiler` (`order: 'post'`); style files themselves are never CSS Modules either |
| 2.7.2 | two builds of one root in one process that differ in `externals` or bundleless settings shared a store key; entries were never released | the key covers `identifiers`, `externals`, bundleless mode and Rslib's output root (relative); an entry is removed when its compiler shuts down |
| 2.7.3 | shared CSS source maps kept `file` and had `sources` relative to the source root, not the output | `file` and `sourceRoot` removed, `sources` relative to the map's real output path |
| 1.2 | the eval layer's SWC configuration was fixed: decorators or other syntax the app compiles could fail there | the parser, decorator, class field, JSX runtime and import attribute settings come from Rsbuild's SWC options; plugins, browser targets and React Refresh do not (`swc-options.ts`; unit tests, and build tests with legacy and 2022-03 decorators) |
| 6.2.1 (high, migration) | a library built by `@vanilla-extract/rollup-plugin` (`dist/button.css.js` importing `./button.css.js.vanilla.css`) was evaluated again and lost its CSS | `isCompiledStyleModule`: a style file that imports a `.vanilla.css` file or a runtime of compiled output, and neither `@vanilla-extract/css` nor a file scope, goes through the normal JS pipeline; new `include` / `exclude` options. `tests/integrations/tests/rollup-lib.test.ts` (also asserts that the official Vite and webpack plugins fail on the same library) |
| 6.2.2 | options of the official plugins in a JS config were ignored without a word | `outputCss`, `test`, `emitCssInSsr` throw; `esbuildOptions`, `processCss`, `allowRuntime`, `runtime`, `unstable_mode` and unknown keys warn |
| 6.2.4, 6.2.5, 7.2.3, 7.2.4 | documentation: asset placeholders in the eval layer, `externals` resolved from the app root in pnpm workspaces, the official `'1/2'` names, `identifiers === 'debug'` (not "development") for export registration, the options overview, the Rslib `exports` example and `.d.cts` shims, Chinese wording | docs site (both languages), package README, this document |
| 5.2.1 | `source.define` had no test | build tests (`describe('source.define')`) |
| 4.1 | `docs/spike/` (its own lockfile) and stale statements in this document | spike removed (§3.1), this document updated |
| 4.2, 4.3 | no canary against upstream releases; `lint:package` not run on Windows | `.github/workflows/canary.yml` (weekly and on demand, latest releases as pnpm overrides, not a pull request check); `lint:package` is a Node script (`scripts/lint-package.mjs`) and runs in the Windows job |

Not changed, and why:

- **5.2.2 / 5.2.4**: there is still no browser test of an HMR error and recovery (the watch case above covers the build side and the adapter stack), no runtime assertion of `output.injectStyles` in bundleless mode and no automated `rslib build --watch` test (§7.7).
- **5.2.5**: the 300 ms wait after each HMR assertion stays: it keeps the tests away from the Rspack 2.3.4 CSS HMR race (`docs/upstream/rspack-css-hmr-race.md`), and is left as it is.
- **4.2**: `lib-css.ts` (594 lines) is not split yet; a later refactor.
- **4.3**: a `.cts` config with `moduleResolution: "node16"` in a `"type": "commonjs"` project gets TS1479 (the package is ESM only); not changed.
- **7.2.1 / 7.2.2**: the README links point at `main`, so the npm release comes after the merge; the sitemap waits for the site URL.

A second external review, of PR #2 (HEAD `4f15b4b`), on the code above. Each item was reproduced with a test that failed before the fix.

| ID | Issue | Resolution |
| --- | --- | --- |
| 2.1 | `include` / `exclude` sat on the outer style file rule, so they also applied in the eval layer: an excluded library composed by an app style file ran as plain JS and its CSS became an asset placeholder (lost when no app JS imported the library); a style file outside `include` that an included one imports ran without a file scope ("Styles were unable to be assigned to a file"); `compiledCssImports` kept only `.vanilla` names, dropping `./assets/8f9a1b.css` of a module found by its recipe runtime | `include` / `exclude` apply to the main compilation only; in the layer every style file is scoped, except compiled output and what `exclude` names (loader mode `compiled`: run as it is, its CSS imports noted for the main loader); a module known to be compiled contributes every relative `.css` import; `.vanilla_<hash>.css` is recognized. Build tests (`include / exclude`), `rollup-lib.test.ts` with `assetFileNames: '[hash][extname]'` |
| 2.2 | raw-source scans: a comment naming `@vanilla-extract/css/fileScope` skipped the file scope; a commented `import "./a.vanilla.css"` made a source file look compiled; `@vanilla-extract/sprinkles/createUtils` counted as a compiled-only runtime, though it is a public entry point; the re-pointed scope of pre-compiled output was not counted; the lexer read `</div>` as a regex, missed `export default /re/` and `obj.if(x) / 2` | `moduleSpecifiers`: the lexer in a length-preserving mode, so specifiers are read at their real positions (also the re-pointed `setFileScope(...)` call); `createUtils` is evidence neither way; the re-pointed scope is counted in `pushedFileScopes`; `</` is not a regex, `default` takes an operand, keyword-named methods are calls. Unit tests in `file-scope.test.ts`. JSX text with quotes is still not lexed as JSX |
| 2.3 | the eval layer's inherited SWC options were not in the persistent cache version; `inspectConfig()` left a store entry nobody released; documentation wording | the stable-serialized options are appended to `cache.version` on the final config (e2e `build-cache: inherited SWC options`); the store entry goes into `globalThis` when a compiler acquires it (`store-instances.test.ts`); README, CHANGELOG, migration (zh) and this document |

A review of those fixes found: the watch tests waited for "the second build", which a watcher that re-reports the fixture's files right after start-up (or a half-written file) makes fail; the specifier pattern was quadratic on whitespace runs (blanked comments); the docs did not say that Rslib bundleless builds do not carry an excluded library's CSS, or that an excluded source style file fails with `Styles were unable to be assigned to a file`. The tests now write files atomically and wait for the build that has the edit, checking the errors of every build and failing at once on a wrong one; the plugin's build test files set a 120 s test timeout; `import\s*(?:\(\s*)?` crosses a whitespace run once, with a timing test, and the lexer keeps its last result per mode (one source is asked several questions); the options and troubleshooting pages state both cases.

## 9. Milestones

- **M0 (done)** spike v2: `docs/spike/plugin/`, `docs/spike/verify.mjs` 53/53 (removed from the tree after 0.1.0; `git show f718207`).
- **M1** core plugin: turn the spike into a TypeScript package; write unit tests with Rstest (the serializer against the cases of the official `serializeVanillaModule`, the renaming against the cases of `babel-plugin-debug-ids`); move the `verify.mjs` scenarios to e2e; add Playwright to verify browser HMR; handle the request length.
- **M2** Rstack verification: Rslib bundle mode, Rstest, Rspress, storybook-rsbuild, Windows CI.
  - **M2a (done)** conformance: `tests/conformance` compares this plugin with the official webpack plugin on upstream fixtures (see §3.1), included in `pnpm test`.
  - **M2b (done)** Rstack and Windows: `tests/integrations` (Rslib, Rstest, Rspress, storybook-rsbuild, Modern.js, about 10 seconds, included in `pnpm test`), see §6; Windows path handling and the CI job, see §7.8. After the adversarial review: fixed the externals performance, externals added later, MF shared, duplicate registration, symlinked root directories and the cache panic (§6).
- **M3** Rslib bundleless, documentation site (Rspress), migration guide from webpack-plugin.
  - **M3a (done)** Rslib bundleless output (§6.1), which also fixed the build failure of `url()` assets in style files in Rslib bundle mode. After the adversarial review: the JS is renamed `_css.js` (the consumer's VE integration would compile `.css.js` again), `cssModules.auto` does not apply to VE's CSS (also in bundle mode), a scope without an entry gets its own file at a stable path (cascade order), linking is decided per entry, the output of the extract loader is intercepted per module, the output check, and output that does not depend on paths.
  - **M3b (done)** documentation site and migration guide: `website/` (a private workspace package, Rspress 2.1.5, English as the default language plus Simplified Chinese, 13 pages per language: home, introduction, getting started, options, how it works, Rslib / Rstest / Rspress / Storybook / Modern.js, differences from the official plugin, migration, troubleshooting). The site is styled with this plugin itself (the `components/Pipeline.tsx` diagram, the footer in `theme/` and the light and dark global themes). Verification: `website/tests/site.test.ts` checks that both languages have the same file set, navigation structure, heading anchors, code blocks and MDX components; after building the site, it checks the internal links, assets and anchors of every page, that the two conformance tables are in sync with `tests/conformance/README.md`, and that the options page covers every option in the source (Rspress itself also checks Markdown for dead links and anchors in production builds); `tests/integrations/tests/docs.test.ts` writes the configuration snippets marked `fixture=` in the docs into the matching fixtures and builds or runs them with the real CLI (8 snippets), JSON snippets must be part of a file in the fixture, the claim on the Storybook page that "registering in both places is an error" has a test case too, and the snippet in the package README equals the `getting-started` fixture; `tests/integrations/tests/migration.test.ts` builds the same React app with the before and after configurations that the migration guide includes verbatim (the webpack plugin configuration of the Rsbuild guide + `tools.cssLoader.url: false`, and this plugin): production CSS rules, the rendered DOM and computed styles match, and development class names match. The package README was cut down to a version for npm users (installation, minimal usage, key caveats, documentation links), with the details moved to the documentation site; a root README was added. The site URL, the repository URL and the license were not decided at the time (for the latter two, see "Release preparation" below). After the adversarial review: a new `externals` option (strings / RegExps, applying only to the evaluation layer; matching packages are loaded with Node `require` from the project root; strings go into a native `byLayer` table, RegExps are merged into one function called only inside the layer; external modules are shared per request and cannot be resolved per importer, so they are all resolved from the root), which solves packages that read files next to `__dirname` or load native addons; `export { local as exported }` (including `as default`) names the debug identifier after the local variable name, as Babel does (`exportLocalNames`, a regular expression plus stripping of comments/strings, not a parser); the package name is now found the way `getPackageInfo` of `@vanilla-extract/integration` does it, by searching upward for the nearest `package.json` with a `name` (file paths stay relative to the project root; '' when none is found, where upstream throws); a build-time warning when `css-loader` has `url: false`. `tests/integrations/tests/parity.test.ts` compares with the official plugin on Rsbuild: `externals`, a root without a `package.json` (or with one that has no `name`), the dev names of export lists, with identical results. Docs: the package README can be read on its own again (option signatures, where to register in each tool, Rslib `exports`, migration essentials), the comparison table on the introduction page states the basis of each row, Vite `inlineCssInDev` is now injected only under the dev server (snippet verified with the dev server), the Markdown outputs drop the test attributes and `{#id}`, `site.test.ts` adds checks that compare inline code, links, numbers and paragraph counts per paragraph / list item / table row, and the Chinese terminology is unified (one fixed Chinese term each for asset, resource and marker). The `<loc>` entries of the sitemap are relative paths, to be configured once the site URL is decided.
- **Release preparation (0.1.0)** MIT license (Copyright (c) 2026 YiCChi, one `LICENSE` each in the root and the package directory, `THIRD_PARTY_NOTICES.md` unchanged); repository https://github.com/YiCChi/rsbuild-plugin-vanilla-extract, which the package's `repository` / `homepage` / `bugs` point to; the links in the package README became absolute GitHub URLs on the `main` branch, with a note that the documentation site is not live yet; a `CHANGELOG.md` was added to the package; the documentation site got a GitHub social link and edit links. The site URL is still undecided (the sitemap likewise). The npm release awaits user review.
- **External review of 0.1.0** see §8.1: the code fixes, then documentation, repository cleanup and CI (canary workflow, `lint:package` on Windows).
- **Upstream**: require support in Rspack's `executeModule`; propose to vanilla-extract splitting a babel-free core out of integration.

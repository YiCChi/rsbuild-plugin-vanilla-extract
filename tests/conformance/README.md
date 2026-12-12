# Conformance with vanilla-extract's own tests

This package builds vanilla-extract's upstream test fixtures, and a few fixtures of its
own, with Rsbuild twice: once with `rsbuild-plugin-vanilla-extract` ("ours") and once
with `@vanilla-extract/webpack-plugin` registered through `tools.rspack.plugins` as
[Rsbuild's CSS-in-JS guide](https://rsbuild.rs/guide/styling/css-in-js) describes
("official"). It compares what the two builds export, render and emit, and checks ours
against the expectations upstream's own tests store, at the versions this package
installs.

```sh
pnpm test:conformance                  # from the repository root; also part of `pnpm test`
UPDATE_CONFORMANCE_README=1 pnpm test:conformance
```

The second command rewrites the two generated sections of this file (results and
deviations). Without it, the suite fails when they no longer match the run. The test
script builds the plugin first when `dist/` is older than `src/`
(`scripts/ensure-plugin-dist.mjs`), so a filtered run never tests stale code.

`@vanilla-extract/webpack-plugin` and what it pulls in (Babel, esbuild, and `webpack`,
its peer, declared here) are dev dependencies of this package only.
`@vanilla-extract/integration`, the core of the official plugin, is declared too: its
version is pinned in the workspace catalog and applied to the whole workspace through
`overrides`, so the official build uses that version.

The suite runs at the versions of the workspace catalog. The plugin README states
production output equal to `@vanilla-extract/webpack-plugin` 2.3.17 and later; CI also runs
the suite at that floor, the versions of `floor.json` (webpack plugin, integration, and
`@vanilla-extract/css` at the floor of the peer range). A weekly workflow
(`.github/workflows/conformance-versions.yml`) runs it at the latest releases, and at the
floor webpack plugin and integration with the last release of each `@vanilla-extract/css`
minor. To run one of these sets locally:

```sh
node scripts/conformance-versions.mjs floor     # from the repository root; or `latest`,
                                                # or `floor @vanilla-extract/css@1.18.0`
pnpm install --no-frozen-lockfile
CONFORMANCE_VERSIONS=floor pnpm test:conformance
git checkout pnpm-workspace.yaml pnpm-lock.yaml tests/conformance/package.json && pnpm install
```

The last line discards other edits to these files. Such a run compares with the official
plugin only. It skips upstream's snapshots (made with a newer `@vanilla-extract/css`) and
the README table. `@vanilla-extract/css` before 1.21.0 does not support `@scope` and
repeats the sprinkles fixture's `@scope` rule, in both builds (`NO_SCOPE_DUPLICATES` in
`tests/expected.ts`, [#32](https://github.com/YiCChi/rsbuild-plugin-vanilla-extract/issues/32)).

## Fixtures

### Upstream material

`upstream/` holds copies from
[vanilla-extract-css/vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract)
at commit `995d1e8`, MIT licensed, Copyright (c) 2021 SEEK (`upstream/LICENSE`). Paths
are upstream's. The copies are byte-identical; no file was adjusted. `CHANGELOG.md`
files were not copied.

| Copied | Used for |
| --- | --- |
| `fixtures/{features,layers,low-level,recipes,sprinkles,template-string-paths,themed,thirdparty,unused-modules}` | built as apps (entry `src/index.ts`) |
| `tests/e2e/*.playwright.ts-snapshots/*-mini-css-extract--*.css` | upstream's CSS for webpack + css-loader + mini-css-extract, the official plugin's own setup |
| `tests/compiler/fixtures/{assets-inline-limit,class-composition,empty-recipe-css,importer-tree,no-css-output,recipes,selectors,tsconfig-paths,unused-compositions,vite-config}` | built with a generated page (`compiler/<name>`) |
| `tests/compiler/compiler.test.ts` | its inline snapshots, parsed by line number in `tests/upstream-compiler.ts`: 14 module sources (CSS imports, exported strings), 16 CSS snapshots, 5 assertions |

`compiler/vite-config` maps upstream's `viteResolve.alias` to Rsbuild's `resolve.alias`
and leaves out `plugin.css.ts`, which imports a virtual module a Vite plugin serves.
`image.css.ts` writes a root-relative `url('/fixtures/vite-config/test.jpg')` itself;
css-loader is told to leave root-relative URLs alone (`tools.cssLoader.url.filter`), as
any stylesheet holding such a URL would need, and the page's request for it is expected.

Not used, and why:

- `fixtures/next-16-app-pages-router`, `tests/e2e/fixtures-next-unified.playwright.ts`,
  `tests/e2e/css-deduplication.playwright.ts`: Next.js (out of scope, design §1).
- `fixtures/react-library-example`: input of the Rollup plugin's library build tests; no
  page, no snapshot. Library output is checked with `themed` instead (see below).
- `tests/compiler/fixtures/vite-config/plugin.css.ts` (see above).
- `tests/vite-plugin/*`: behaviour of the Vite plugin.
- `tests/{jsdom,recipes,sprinkles,types,walkObject}`: unit tests of the runtime packages,
  independent of the bundler integration.
- `index.html` of each fixture is copied but not used: it is Vite's entry page. Upstream's
  webpack setup uses HtmlWebpackPlugin's default page; the builds here use Rsbuild's.
- Upstream's screenshots (`tests/e2e/snapshots/*.png`) are renders of Chrome on macOS; the
  screenshots here compare ours with official on the same machine instead.

### Supplemental fixtures

`supplemental/` holds this repository's own fixtures (not upstream copies) for what
upstream's fixtures do not exercise, built and compared with both plugins the same way:

- `api`: a flat exported theme contract, `createGlobalTheme`, `createGlobalThemeContract`,
  `assignVars`, `@vanilla-extract/dynamic`'s `assignInlineVars`, a recipe with a compound
  variant and no debug id, `export { root as alias }`, an exported array, an exported
  object keyed by a variable, `keyframes`, `globalKeyframes`, `createViewTransition`,
  `@container`, `@supports`, `layer`, `globalLayer`, `fontFace` with an array;
- `api+identifiers-fn`: the same with a custom `identifiers` function for both plugins;
- `cjs`: a CommonJS style file;
- `packages`: a library in `node_modules` that ships its style source with an explicit
  `setFileScope` (re-pointed by both plugins), and a `"sideEffects": false` library whose
  style file holds only a `globalStyle`;
- `assets`: an asset used in CSS and exported, emitted as a file (`dataUriLimit: 0`).

### Variants of upstream fixtures

- `compiler/assets-inline-limit+no-inline`: `output.dataUriLimit: 0` (upstream's
  `assetsInlineLimit: 0` case). The official plugin gets the guide's
  `tools.cssLoader.url: false` for imported assets; ours gets nothing.
- `compiler/assets-inline-limit+no-inline-no-guide`: the same without the guide's setting,
  where the official plugin fails (recorded below).

### Harness (not part of the copies)

Each fixture is copied to a fresh temp directory in the layout upstream builds it in, so
file scopes hash the same inputs (`packageName + path relative to the root`):

- `fixtures/<name>`: the root stands for upstream's repository root, with a generated
  `package.json` named `vanilla-extract` (webpack's default `context` is the cwd, the
  repository root). The fixture keeps its path `fixtures/<name>/`. Production class names
  are then the same as in upstream's snapshots (`tests/e2e/…-mini-css-extract--production.css`).
- `compiler/<name>`: the root stands for `tests/compiler` (`createCompiler({ root: __dirname })`),
  `package.json` named `@vanilla-extract-private/tests` (upstream's `tests/package.json`).
- `supplemental/<name>`: root package `conformance-supplemental`.

In that directory the harness adds:

- `node_modules` links to the packages installed here (`@vanilla-extract/css`,
  `dynamic`, `recipes`, `sprinkles`, the two plugins, `@rsbuild/core`), for `thirdparty`
  the two workspace links pnpm makes upstream (`@fixtures/thirdparty-dep`,
  `@fixtures/thirdparty-dep-dep`), and for `supplemental/packages` copies of its libraries;
- `__conformance__/probe.ts`: imports every style file and stores their exports, serialized,
  on `window` (functions: their own properties and the result of a call without
  arguments). It is a second Rsbuild environment, with its own compiler and output, so it
  does not change what the fixture's environment emits;
- `__conformance__/render.ts` (fixtures without a page): one element per exported class list;
- one `rsbuild.<variant>.<mode>.mjs` per build. Ours and official differ only in the plugin
  line (and the guide's `tools.cssLoader.url: false` where a fixture imports assets). The
  guide's `splitChunks` group and React Refresh exclude are for the dev server's HMR and
  for React; neither applies to these builds.

Both builds of a fixture run in the same directory, with the same Rsbuild defaults
(Lightning CSS, minification in production) and the same `@vanilla-extract/css` instance.

## What is compared

For each fixture, in a production build (`rsbuild build`) and a development-mode build
(`rsbuild build` with `mode: 'development'`; not the dev server):

- **names**: the probe's serialized exports and the `document.body.innerHTML` of the
  fixture's page, both read in Playwright Chromium.
- **CSS**: the stylesheets the page links, in document order. In the development-mode
  build also the CSS modules each style module imports, in order (read from the bundle,
  which names modules by request).
- **JS** (production): every emitted JS file and `index.html`, byte for byte.
- **raw CSS**: a third and fourth build per mode, without Lightning CSS
  (`tools.lightningcssLoader: false`) and without minification: the CSS as each plugin
  hands it to Rsbuild, where nothing merges duplicates. Same rule count, no rule twice.
- **upstream CSS**: e2e fixtures, ours (raw) against upstream's CSS snapshot: ✅ when it
  equals the snapshot after upstream's own normalization (cssnano's lite preset +
  prettier, as `test-helpers/getStylesheet`); ≈ when it equals once the snapshot went
  through the same Rsbuild CSS pipeline. Compiler fixtures: each CSS snapshot must appear,
  rule by rule and in order, in ours (raw, normalized the same way); ≈ where the snapshot's
  `url()` is Vite's.
- **upstream exports, imports**: compiler fixtures, the exported strings and CSS imports
  of `processVanillaFile` and the last two tests' assertions.
- **screenshot**: the page at upstream's two viewports (1200×1080, 414×896), ours against
  official, pixelmatch (threshold 0.1); 0 differing pixels.
- **assets**: every `url()` of ours that is not a data URI, and every exported asset URL,
  is a file of the output.

**Rslib bundleless library** (`tests/bundleless.test.ts`, production only): `themed`, the
fixture of the Rollup plugin's `preserveModules` tests, built as a bundleless library with
Rslib and this plugin (one `<name>_css.js` and one `<name>_css.css` per style file,
design §5). Its style modules, imported in Node, export what the official plugin's and
this plugin's bundle-mode probes export; its CSS files (raw) hold the official raw CSS's
top-level nodes, each once and in the official order within every file; a plain Rsbuild
app consuming the library (no vanilla-extract plugin) renders the same DOM, computed
colors, rule count and screenshot (0 differing pixels) as the official app.

Legend: ✅ identical, ≈ equivalent (same after the normalization above, `url("x")` and
`url(x)` taken as equal), ⚠️ only the documented debug-name deviations (listed below,
each asserted), ⚠️ ² / ⚠️ ³ a recorded difference (footnotes), — ¹ the official plugin
cannot build it, — nothing to compare, ❌ anything else (none). In development a name
differs only in its debug prefix (`<prefix>__<hash><count>`); the suite reduces every
identifier to its `<hash><count>` and requires the rest to be identical, then lists the
prefixes that differ and requires them to equal the documented list.

## Results

<!-- results:start -->
| Fixture | Prod names | Prod CSS | Prod JS | Dev names | Dev CSS | Raw CSS (prod / dev) | Upstream CSS (prod / dev) | Upstream exports, imports (prod / dev) | Screenshot |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `features` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `layers` | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `low-level` | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `recipes` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `sprinkles` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `template-string-paths` | — ¹ | — ¹ | — ¹ | — ¹ | — ¹ | — ¹ / — ¹ | ✅ / ✅ | — / — | — ¹ |
| `themed` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `thirdparty` | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ / ⚠️ | ✅ / ⚠️ | — / — | ✅ |
| `unused-modules` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | — / — | — / — | ✅ |
| `compiler/assets-inline-limit` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / ≈ | — / ✅ | ✅ |
| `compiler/assets-inline-limit+no-inline` | ✅ | ✅ | ✅ | ✅ | ≈ | ≈ / ≈ | — / ≈ | — / ✅ | ✅ |
| `compiler/assets-inline-limit+no-inline-no-guide` | — ¹ | — ¹ | — ¹ | — ¹ | — ¹ | — ¹ / — ¹ | — / — | — / — | — ¹ |
| `compiler/class-composition` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | ✅ / ✅ | ✅ / ✅ | ✅ |
| `compiler/empty-recipe-css` | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ / ✅ | — / — | — / ⚠️ ² | ✅ |
| `compiler/importer-tree` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / — | — / — | ✅ |
| `compiler/no-css-output` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / ✅ | — / ✅ | ✅ |
| `compiler/recipes` | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ / ⚠️ | — / ⚠️ | — / ✅ | ✅ |
| `compiler/selectors` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / ✅ | — / ✅ | ✅ |
| `compiler/tsconfig-paths` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / ✅ | — / ✅ | ✅ |
| `compiler/unused-compositions` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / ✅ | — / ⚠️ ² | ✅ |
| `compiler/vite-config` | ✅ | ✅ | ✅ | ✅ | ≈ | ≈ / ≈ | — / ≈ | — / ✅ | ✅ |
| `supplemental/api` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | — / — | — / — | ✅ |
| `supplemental/api+identifiers-fn` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ / ✅ | — / — | — / — | ✅ |
| `supplemental/cjs` | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ / ⚠️ | — / — | — / — | ✅ |
| `supplemental/packages` | ✅ | ⚠️ ³ | ⚠️ ³ | ✅ | ⚠️ ³ | ⚠️ ³ / ⚠️ ³ | — / — | — / — | ⚠️ ³ |
| `supplemental/assets` | ✅ | ✅ | ⚠️ ³ | ✅ | ≈ | ✅ / ✅ | — / — | — / — | ✅ |

¹ The official plugin fails to build this fixture on Rsbuild (asserted). `template-string-paths`: `src/[id]/index.css.ts` and `src/[[id]]/index.css.ts` fail with `Didn't get a result from child compiler`. The plugin names its child compiler's output after the file path with `[id]` escaped as `[\id\]`, webpack's syntax for a literal `[id]`. Rspack 2.3.4 keeps the backslashes in the asset name (`output.filename: 'src/[\id\]/index.css.ts'` emits `src/[\id\]/index.css.ts`), so the asset the plugin then looks up under the file path is not there. `compiler/assets-inline-limit+no-inline-no-guide`: With `output.dataUriLimit: 0` and without the guide's `tools.cssLoader.url: false`, the CSS of `styles.css.ts` holds the URL the child compilation emitted (`/static/svg/square.<hash>.svg`), and css-loader then fails to resolve it as a module (`Can't resolve '/static/svg/square.<hash>.svg'`). With the guide's setting it builds (`compiler/assets-inline-limit+no-inline`). This plugin needs no setting: its CSS holds a relative URL to the source file, which css-loader resolves and emits.

² Upstream's own expectation differs, and the official plugin on Rsbuild differs from it in the same way (asserted). `compiler/unused-compositions` (compiler.test.ts:383 exports of fixtures/unused-compositions/styles_a.css.ts), `compiler/unused-compositions` (compiler.test.ts:393 exports of fixtures/unused-compositions/styles_b.css.ts): The Vite compiler keeps the class of a composition no selector uses (`style([shared])`); @vanilla-extract/integration's `processVanillaFile`, which the webpack plugin uses, strips it from the exported string, and so does this plugin. The official plugin on Rsbuild exports the same value as ours. `compiler/empty-recipe-css` (compiler.test.ts:877 imports): The Vite compiler leaves out the CSS import of a file scope whose CSS is empty (`recipe()` registers `style({})` for its base class). @vanilla-extract/integration's `processVanillaFile` imports every file scope that registered CSS objects, empty or not, and so does this plugin; the official plugin on Rsbuild imports the same modules (the empty one adds no CSS).

³ A deliberate difference from the official plugin (asserted). `supplemental/packages`: `side-effect-free-lib` declares `"sideEffects": false`, and its `global.css.js` holds only a `globalStyle`. This plugin marks style files as side effects, so the import survives and its CSS is emitted. @vanilla-extract/webpack-plugin marks only its virtual CSS modules, so Rspack drops `global.css.js` and the global style is lost (the body outline is missing). The production JS differs only in `index.html` (the stylesheet name carries the CSS hash). `supplemental/assets`: An exported asset URL: this plugin exports an import of the asset, so Rspack emits the asset module and the URL follows the runtime public path; the official plugin exports the string its child compilation produced (`"/static/svg/logo.<hash>.svg"`). The values are equal here and the file exists; the production JS differs (322 B vs 151 B).
<!-- results:end -->

## Documented deviations (development-mode build)

[docs/differences.md](../../docs/differences.md#debug-class-names) explains them. Rules:
`not-exported` (no export holds the value: file name only, or VE's own partial id),
`escaped-key` (characters outside `[A-Za-z0-9_-]` become `_`), `named-by-export` (an export
holds a value VE created without an id: named after the export), `array-index` (a value in
an exported array: the index is part of the name). Variables are shown without their `--`.

<!-- deviations:start -->
36 identifiers in 12 fixtures.

| Fixture | Identifier | Official | Ours | Rule | Source |
| --- | --- | --- | --- | --- | --- |
| `features` | `87f2ru6` | `features_styleCompositionInSelector__87f2ru6` | `features__87f2ru6` | not-exported | `style({ color })` nested in `style([...])` |
| `features` | `87f2ru7` | `features_styleCompositionInSelector__87f2ru7` | `features__87f2ru7` | not-exported | `style({ backgroundColor })` nested in `style([...])` |
| `features` | `87f2ru9` | `features_styleVariantsCompositionInSelector_variant__87f2ru9` | `features__87f2ru9` | not-exported | `style()` nested in a `styleVariants` value |
| `features` | `87f2rua` | `features_styleVariantsCompositionInSelector_variant__87f2rua` | `features__87f2rua` | not-exported | `style()` nested in a `styleVariants` value |
| `layers` | `18onbx40` | `styles_base__18onbx40` | `styles__18onbx40` | not-exported | local `const base = layer({ parent: lib })` |
| `layers` | `18onbx42` | `styles_utilities__18onbx42` | `styles__18onbx42` | not-exported | local `const utilities = layer({ parent: lib })` |
| `low-level` | `cj5d030` | `color__cj5d030` | `cj5d030` | not-exported | local `const color = createVar()` |
| `recipes` | `spi1fr2` | `styles_calm__spi1fr2` | `styles__spi1fr2` | not-exported | local `const calm = createTheme(...)`, used as a recipe variant (`tone: { calm }`) |
| `recipes` | `spi1fr3` | `styles_angry__spi1fr3` | `styles__spi1fr3` | not-exported | local `const angry = createTheme(...)` |
| `recipes` | `spi1fre` | `styles__spi1fre` | `styles_parentRecipe__spi1fre` | named-by-export | `export const parentRecipe = recipe({ variants })`: no `base` |
| `sprinkles` | `3nw5tz0` | `alpha__3nw5tz0` | `3nw5tz0` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz1` | `textAlpha__3nw5tz1` | `3nw5tz1` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz1u` | `styles__3nw5tz1u` | `styles_preComposedSprinklesUsedInSelector__3nw5tz1u` | named-by-export | `export const preComposedSprinklesUsedInSelector = sprinkles({...})` |
| `sprinkles` | `3nw5tz2` | `color__3nw5tz2` | `3nw5tz2` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz3` | `styles_containerName__3nw5tz3` | `styles__3nw5tz3` | not-exported | local `createContainer()` |
| `themed` | `blj6yb0` | `styles_impact__blj6yb0` | `styles__blj6yb0` | not-exported | local `const impact = fontFace(...)` |
| `themed` | `blj6yb2` | `styles_iDunno__blj6yb2` | `styles__blj6yb2` | not-exported | local `const iDunno = style(...)` |
| `themed` | `blj6yb4` | `blankVar1__blj6yb4` | `blj6yb4` | not-exported | local `createVar({ syntax, ... })` |
| `themed` | `blj6yb5` | `blankVar2__blj6yb5` | `blj6yb5` | not-exported | local `createVar()` |
| `themed` | `blj6yb6` | `styles_opacity_1/2__blj6yb6` | `styles_opacity_1_2__blj6yb6` | escaped-key | `styleVariants({ '1/2': ... })` |
| `themed` | `blj6yb7` | `styles_opacity_1/4__blj6yb7` | `styles_opacity_1_4__blj6yb7` | escaped-key | `styleVariants({ '1/4': ... })` |
| `themed` | `cdwe0v7` | `themes_themeLayer__cdwe0v7` | `themes__cdwe0v7` | not-exported | local `const themeLayer = layer()` |
| `thirdparty` | `19mmd6u0` | `color__19mmd6u0` | `19mmd6u0` | not-exported | local `createVar()` |
| `unused-modules` | `13dn9qt0` | `reset_default__13dn9qt0` | `reset__13dn9qt0` | not-exported | `export default style(...)` |
| `unused-modules` | `1mtonhh0` | `shared_default__1mtonhh0` | `shared__1mtonhh0` | not-exported | `export default style(...)` |
| `unused-modules` | `ej6spg0` | `unused_className__ej6spg0` | `unused__ej6spg0` | not-exported | local `const className = style(...)` |
| `unused-modules` | `plqi3i0` | `used_className__plqi3i0` | `used__plqi3i0` | not-exported | local `const className = style(...)` |
| `supplemental/api` | `1f3vw6p7` | `recipes_list__1f3vw6p7` | `recipes_list_0__1f3vw6p7` | array-index | `export const list = [style(...), style(...)]` |
| `supplemental/api` | `1f3vw6p8` | `recipes_list__1f3vw6p8` | `recipes_list_1__1f3vw6p8` | array-index | `export const list = [style(...), style(...)]` |
| `supplemental/cjs` | `1wi4a0v1` | `styles__1wi4a0v1` | `styles_box__1wi4a0v1` | named-by-export | CommonJS `exports.box = style(...)`: Babel's debug ids name declarations only |
| `supplemental/cjs` | `1wi4a0v2` | `styles__1wi4a0v2` | `styles_label__1wi4a0v2` | named-by-export | CommonJS `exports.label = style(...)`: Babel's debug ids name declarations only |
| `compiler/empty-recipe-css` | `1vum5mn1` | `recipe__1vum5mn1` | `recipe_root__1vum5mn1` | named-by-export | `export const root = recipe({ variants })`: no `base` |
| `compiler/recipes` | `129pj252` | `recipeClassNames_basic_spaceWithDefault_large__129pj252` | `recipeClassNames_spaceWithDefault_large__129pj252` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj253` | `recipeClassNames_basic_spaceWithoutDefault_small__129pj253` | `recipeClassNames_spaceWithoutDefault_small__129pj253` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj255` | `recipeClassNames_basic_color_red__129pj255` | `recipeClassNames_color_red__129pj255` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj257` | `recipeClassNames_basic_rounded_true__129pj257` | `recipeClassNames_rounded_true__129pj257` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
<!-- deviations:end -->

## Not verified here

- `rsbuild dev` (the dev server): development output is checked with a development-mode
  `rsbuild build`. Dev server and HMR are covered by `tests/e2e`.
- Node / SSR environments, `output.emitCss`, persistent cache: covered by `tests/e2e`.
- Pixel comparison with upstream's own screenshots (macOS renders).
- Other bundler snapshots upstream stores (esbuild, Vite, Parcel): the comparison is with
  webpack's, the official plugin this one replaces.
- Development-mode JS byte for byte: module ids there are the requests, which differ
  between the plugins by design (the CSS imports they name are compared instead).

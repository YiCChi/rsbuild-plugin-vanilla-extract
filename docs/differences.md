# Differences from @vanilla-extract/webpack-plugin

In production builds, output matches `@vanilla-extract/webpack-plugin` (on Rsbuild) with a few targeted improvements for `"sideEffects": false` packages, dynamic route directories, precompiled libraries, and CSS chunk placement. Development debug class names and build-time module evaluation follow Rspack's export-based and layer-based model instead of Babel and child compilers.

| Case                                                                          | Webpack plugin                                                        | This plugin                                        |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------- |
| Style files in `[id]` or `[[id]]` directories                                 | fails: `Didn't get a result from child compiler`                      | builds                                             |
| A `globalStyle()`-only file in a `"sideEffects": false` package               | its CSS is dropped                                                    | kept: style files are marked as side effects       |
| Production CSS chunk placement (when a vendor or `vanilla` split chunk forms) | placed in a `node_modules` split chunk, loaded before the entry chunk | stays in the entry chunk in import order           |
| An exported asset URL (`export const logo = logoUrl`)                         | the string its child compilation produced                             | an import of the asset: same URL, other JavaScript |
| An asset above the inline limit, without `tools.cssLoader.url: false`         | fails                                                                 | builds; the setting breaks assets here             |
| A library's `dist/button.css.js` built by `@vanilla-extract/rollup-plugin`    | compiled again, fails                                                 | left to the normal JS and CSS pipeline             |
| Debug class names                                                             | named after variables (Babel)                                         | named after exports (below)                        |
| webpack 5, Next.js                                                            | supported                                                             | not supported                                      |

The `[id]` failure in the webpack plugin comes from the child compiler's output name: `[id]` is escaped as `[\id\]` and Rspack 2.3 preserves the backslashes, so the asset lookup fails.

## CSS chunking and cascade order

The webpack plugin requests each style file's extracted CSS through `node_modules/@vanilla-extract/webpack-plugin/extracted.js`, so Rspack's built-in `defaultVendors` split-chunk group (`/[\\/]node_modules[\\/]/`) — and Rsbuild's guide `splitChunks.cacheGroups.vanilla` group — match it. Whenever a vendor or `vanilla` split chunk forms, style-file CSS is emitted into that chunk and its `<link>` loads before the entry chunk.

This plugin uses the style file itself as the virtual CSS module's resource, so the CSS stays with the entry chunk in import order. As a result, a style-file rule that overrides a stylesheet outside `node_modules` (such as app plain CSS or a monorepo workspace package) at equal specificity had no effect under the webpack plugin once a split chunk formed, and takes effect with this plugin.

## Debug class names

The official plugins pass each variable name to vanilla-extract through a Babel transform. This plugin names identifiers after the export that holds them, once the style file has run. `'short'` names and `identifiers` functions are not affected. The differences follow four rules:

- **Unexported values**: When no export holds a value, it keeps the file name prefix only, or the id vanilla-extract assigns internally (such as a recipe variant). Local variables, `export default`, calls nested inside compositions, local `createVar()`, and `layer()` fall into this category.
- **Escaped `styleVariants` keys**: Characters outside `[A-Za-z0-9_-]` in a `styleVariants` key become `_` in both JavaScript and CSS. The official plugins keep the raw character in JavaScript and escape it in the CSS selector.
- **Exports without an internal id**: When an export holds a value created without a Babel variable id (a `recipe` without `base`, `sprinkles({...})`, or CommonJS `exports.x = style(...)`), it receives the export's name rather than only the file prefix.
- **Exported arrays**: Values inside an exported array receive their numeric array index (for example, `card_list_0__…`).

| Code                                                         | Official                                            | This plugin                 |
| ------------------------------------------------------------ | --------------------------------------------------- | --------------------------- |
| `export const root = style(...)`                             | `card_root__…`                                      | same                        |
| `export const tone = styleVariants({ info })`                | `card_tone_info__…`                                 | same                        |
| `export const [themeClass, vars] = createTheme(...)`         | `theme_themeClass__…`                               | same                        |
| `recipe` base / variant / compound                           | `card_card__…` / `…_size_sm__…` / `…_compound_0__…` | same                        |
| `style({}, 'custom')`                                        | `card_custom__…`                                    | same                        |
| `const root = style(...); export { root as alias }`          | `card_root__…`                                      | same                        |
| `styleVariants({ '1/2': … })`                                | `card_width_1/2__…`, `.card_width_1\/2__…` in CSS   | `card_width_1_2__…` in both |
| `const internal = style(...)`, not exported                  | `card_internal__…`                                  | `card__…`                   |
| `export default style(...)`                                  | `card_default__…`                                   | `card__…`                   |
| `const color = createVar()`, not exported                    | `--color__…`                                        | `--…`                       |
| `export const a = style([style(...), ...])`, the nested call | `card_a__…`                                         | `card__…`                   |
| `export const reset = layer({ parent: 'lib' })`              | `lib.card_reset__…`                                 | `lib.card__…`               |
| variants of `const local = recipe(...)`, not exported        | `card_local_size_sm__…`                             | `card_size_sm__…`           |
| `export const button = recipe({ variants })`, no `base`      | `card__…`                                           | `card_button__…`            |
| `export const list = [style(...)]`                           | `card_list__…`                                      | `card_list_0__…`            |

## Evaluation

The webpack plugin starts a child compiler per style file and runs the result with `eval`. This plugin runs `importModule` in a layer of the main compilation, which sets these rules for the modules a style file imports:

- Your loaders and other plugins' rules do not apply. TypeScript, and JavaScript outside `node_modules`, go through SWC with the parser, decorator, class field, and JSX settings of your config (no SWC plugins, browser targets, or React Refresh); JavaScript in `node_modules` runs as it is; JSON is JSON; anything else is an asset placeholder.
- `resolve.alias`, tsconfig paths, `source.define`, and file watching apply.
- Your externals apply to the output only. Inside the layer, only `@vanilla-extract/css`, Node built-ins, and the plugin's `externals` option are external.
- Module Federation `shared` packages cannot be imported (a build error).

Both plugins drop `import './reset.css'` inside a style file, and both load `@vanilla-extract/css` from the project root, so a library's style files use the app's copy.

## Performance

Synthetic benchmark comparing this plugin against `@vanilla-extract/webpack-plugin` on Rsbuild across 303 style files (300 component `.css.ts` modules plus `theme`, `sprinkles`, and `shared` styles using themes, recipes, sprinkles, compositions, global styles, and keyframes; median of 3 runs / 3 watch edits; reproducible with `pnpm bench` via [scripts/bench.mjs](../scripts/bench.mjs)). Real-world numbers vary with project size and module graph.

Measured on Node `v26.13.1`, Linux x64, Intel i7-12700F, `@rsbuild/core@2.3.5`, `@vanilla-extract/css@1.21.3`, and `@vanilla-extract/webpack-plugin@2.3.27`:

| Scenario                      | This plugin | Webpack plugin | Speedup | This plugin Peak RSS | Webpack plugin Peak RSS |
| ----------------------------- | ----------: | -------------: | ------: | -------------------: | ----------------------: |
| Cold build (prod)             |     1836 ms |        4482 ms |   2.44x |            465.1 MiB |              1146.6 MiB |
| Cold build (dev)              |     2104 ms |        7884 ms |   3.75x |            426.0 MiB |              1278.4 MiB |
| Warm build (prod, cache)      |      253 ms |         386 ms |   1.53x |            315.9 MiB |               360.3 MiB |
| Watch initial (dev)           |     2141 ms |        6656 ms |   3.11x |            576.0 MiB |              2871.9 MiB |
| Watch edit (leaf `.css.ts`)   |      142 ms |         687 ms |   4.85x |                    — |                       — |
| Watch edit (root `tokens.ts`) |     1091 ms |        6373 ms |   5.84x |                    — |                       — |

Development JS output for the 303-file fixture is also smaller (`1443.0 KiB` vs `4678.8 KiB`) because virtual CSS requests carry a content hash rather than embedding the CSS text inside module identifiers. An Rslib bundleless cold build (`bundle: false`) of the same 303 style files takes `2670 ms` with `500.4 MiB` peak RSS.

## Conformance verification

Compared against `@vanilla-extract/webpack-plugin` registered on Rsbuild as described in Rsbuild's CSS-in-JS guide. The conformance suite builds vanilla-extract's own test fixtures (upstream commit `995d1e8`) and four of its own with both plugins, comparing exports, DOM, CSS, production JavaScript, and screenshots; the compiled-library case is verified separately in the integration suite. See the generated results and full list of development-name deviations in [tests/conformance/README.md](../tests/conformance/README.md).

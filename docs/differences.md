# Differences from @vanilla-extract/webpack-plugin

Compared with `@vanilla-extract/webpack-plugin` registered on Rsbuild as
Rsbuild's guide describes. The conformance suite builds vanilla-extract's own test fixtures
(upstream commit `995d1e8`) and four of its own with both plugins, and compares exports,
DOM, CSS, production JavaScript and screenshots; the compiled-library row comes from
`tests/integrations`. The generated results and the full list of development-name
deviations are in [tests/conformance/README.md](../tests/conformance/README.md).

Production output is the same except for the side-effects and exported-asset rows below.

| Case                                                                       | Webpack plugin                                   | This plugin                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------- |
| Style files in `[id]` or `[[id]]` directories                              | fails: `Didn't get a result from child compiler` | builds                                             |
| A `globalStyle()`-only file in a `"sideEffects": false` package            | its CSS is dropped                               | kept: style files are marked as side effects       |
| An exported asset URL (`export const logo = logoUrl`)                      | the string its child compilation produced        | an import of the asset: same URL, other JavaScript |
| An asset above the inline limit, without `tools.cssLoader.url: false`      | fails                                            | builds; the setting breaks assets here             |
| A library's `dist/button.css.js` built by `@vanilla-extract/rollup-plugin` | compiled again, fails                            | left to the normal JS and CSS pipeline             |
| Debug class names                                                          | named after variables (Babel)                    | named after exports (below)                        |
| webpack 5, Next.js                                                         | supported                                        | not supported                                      |

The `[id]` failure comes from the child compiler's output name: `[id]` is escaped as `[\id\]`
and Rspack 2.3 keeps the backslashes, so the asset the plugin looks up does not exist.

## Debug class names

The official plugins pass each variable name to vanilla-extract through a Babel transform.
This plugin names identifiers after the export that holds them, once the style file has run.
`'short'` names and `identifiers` functions are not affected. The differences follow four
rules:

- `not-exported`: no export holds the value. It keeps the file name only, or the id
  vanilla-extract gives it (a recipe variant). Local variables, `export default`, calls
  nested in a composition, local `createVar()` and `layer()` fall here.
- `escaped-key`: characters outside `[A-Za-z0-9_-]` in a `styleVariants` key become `_`, in
  JavaScript and CSS alike. The official plugins keep them in JavaScript and escape them in
  the selector.
- `named-by-export`: an export holds a value vanilla-extract created without an id (a recipe
  without `base`, `sprinkles({...})`, CommonJS `exports.x = style(...)`). It gets the export's
  name; Babel names declarations only.
- `array-index`: a value in an exported array gets its index.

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

The webpack plugin starts a child compiler per style file and runs the result with `eval`.
This plugin runs `importModule` in a layer of the main compilation, which sets these rules
for the modules a style file imports:

- Your loaders and other plugins' rules do not apply. TypeScript, and JavaScript outside
  `node_modules`, go through SWC with the parser, decorator, class field and JSX settings of
  your config (no SWC plugins, browser targets or React Refresh); JavaScript in
  `node_modules` runs as it is; JSON is JSON; anything else is an asset placeholder.
- `resolve.alias`, tsconfig paths, `source.define` and file watching apply.
- Your externals apply to the output only. Inside the layer, only `@vanilla-extract/css`,
  Node built-ins and the plugin's `externals` option are external.
- Module Federation `shared` packages cannot be imported (a build error).

Both plugins drop `import './reset.css'` inside a style file, and both load
`@vanilla-extract/css` from the project root, so a library's style files use the app's copy.

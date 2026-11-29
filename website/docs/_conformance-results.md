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

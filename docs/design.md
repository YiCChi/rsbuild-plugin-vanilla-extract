# Design

For contributors. Source: `packages/rsbuild-plugin-vanilla-extract/src`.

## 1. Goals and constraints

- No Babel, esbuild, `eval`, parser or native binary. The only runtime dependency is
  `@emotion/hash`, the hash vanilla-extract uses. `file-scope.ts` replaces `addFileScope` and
  `serialize.ts` replaces `serializeVanillaModule` of `@vanilla-extract/integration`.
- Style files compile in the app's own Rspack compilation, so alias, `source.define`,
  tsconfig paths, watching and the persistent cache apply. Their CSS goes through Rsbuild's
  CSS pipeline.
- Production (`'short'`) class names equal the official plugins'. Development names may
  differ, and every difference is asserted by `tests/conformance`.
- Rsbuild 2 only: no webpack, no Next.js.

## 2. Evaluation: `importModule` in a layer

The main loader (`loader.ts`, mode `main`) calls
`this.importModule('<plugin>/runtime/entry.js?ve-entry&file=<style file>', { layer: 'vanilla-extract' })`.
Rspack builds that graph in the current compilation and executes it with a fresh module
cache. In ESM order, the entry imports `?ve-setup` (sets vanilla-extract's adapter to the
collector in `runtime/collector.js`), the style file, and `?ve-teardown` (removes it). The
entry is the plugin's own file, so editing a style file never changes it, and a file reached
twice through a cycle is one module. When the style file throws, `evaluate.ts` removes the
adapter left behind.

Layer rules (`index.ts`):

- style files get `setFileScope(<path relative to root>, <package name>)` and register their
  exports at the end (mode `scoped`); compiled output and files matching `exclude` run as
  they are (mode `compiled`);
- TypeScript, and JavaScript outside `node_modules`: `builtin:swc-loader` with options from
  `swc-options.ts`: the parser, decorator, class field, JSX runtime and import attribute
  settings of Rsbuild's SWC rule, without plugins, targets or React Refresh;
- JSON as JSON; anything else becomes an asset marker (mode `asset`).

Foreign rules, including those plugins add in `apply()`, are wrapped in
`onAfterCreateCompiler` as `oneOf: [{ issuerLayer }, { test: runtime }, { rules: [rule] }]`,
so they never match in the layer. Own rules and fences carry a marker, an enumerable
`Symbol.for` property (`own-rules.ts`): one for all plugin instances, since environment-level
instances see every compiler, and a property rather than object identity, since other plugins
may replace the rules with copies before the compiler exists (Rsdoctor does); spread and
`Object.assign` copies keep it. Without the runtime rule, evaluation fails with
`RuntimeRuleNotAppliedError`.

Externals (`externals.ts`), set on the final config in `onBeforeCreateCompiler`
(`order: 'post'`): `@vanilla-extract/css` subpaths, Node built-ins and the `externals`
option are a `byLayer` table. `executeModule` has no `require`, so they call one the store
holds (`globalThis.__RSBUILD_VANILLA_EXTRACT__`), resolved from the root: the adapter and
`style()` share one instance. Foreign externals are fenced off the layer, keeping strings in
one native table and merging RegExps and functions into one. `layer-guard.ts` fails the
build when a consume-shared module (Module Federation) reaches the layer.

## 3. Debug names

An identifier is `[<debug prefix>__]<file scope hash><counter>`. The hash tells which file
scope created it. With `identifiers: 'debug'`:

1. each scoped module registers its exports after it ran (`runtime/registry.js`);
2. `rename.ts` maps every identifier of a file scope to an export of that file: a string to
   its export path, an object to the joined keys (`tone_info`), a recipe to its base and
   variants; an explicit debug id is kept, a partial one (a `styleVariants` key) completed;
   the first declared export wins;
3. `process.ts` applies the map to vanilla-extract's structured CSS and the exports before
   `transformCss` escapes anything, so CSS and JavaScript agree.

The map depends only on the defining file's exports, so a file gives the same CSS from every
importer and environment. `'short'` and functions do no renaming.

## 4. Virtual CSS and the CSS store

The main loader replaces the style file with its serialized exports and one import per file
scope with CSS:

```
<scope file>.vanilla.css!=!<plugin>/css-loader.js?key=<store key>&hash=<CSS hash>!<scope file>
```

`css-request.ts` writes and parses it. `scope` and `pkg` name the file scope when the
resource is another file; `out` gives the output path in bundleless mode (§5).

`!=!` lets Rsbuild's CSS rule match it. The resource is the scope's own source file, so every
importer produces the same request (one module, emitted once), and `url()` resolves from it.
The CSS text waits in `css-store.ts`, one store per compiler, pruned after each successful
compilation; the request carries only a content hash. The official plugins put the CSS in
the request, which development module ids then repeat.

The store key (`storeKey` in `index.ts`) hashes the package name, environment and
evaluation options, not the root (library output contains it), unless another root in the
process has the same key.

The persistent cache digest gets the plugin and vanilla-extract versions, the options
(functions by source), target, `emitCss`, `injectStyles` and the bundleless flag; the cache
version gets a hash of the layer's SWC options. A style module restored in a new process
(empty store) evaluates its style file again.

Asset markers become a relative `url()` to the source file in CSS (css-loader resolves it)
and an `import` in the exports.

## 5. Rslib bundleless output

`lib-css.ts`. The mode is detected from Rslib's `rsbuild:lib-css` plugin.

- `output.filename` renames `.css` chunks to `_css`; wrapped Rslib externals rename imports.
- A scope's CSS goes to `<name>_css.css` next to its style file when that file is an entry,
  else to `_vanilla-extract/<name>-<hash>_css.css`, emitted with equal content by each user.
- CSS files of compiled output the style file ran (`collector.compiled`) are copied to
  `_vanilla-extract/<name>-<hash>_css.css` (hash of `<package>/<path in it>` and content;
  the source map names `<package>/<path in it>` too, the same from every install
  location), through a virtual CSS module whose resource is the original file, so url()
  resolves from there. One in the library's own entries is imported where Rslib emits it.
  `inCascade` in `process.ts` orders them among the scopes, as in app builds.
- An `enforce: 'post'` loader pitches before `libCssExtractLoader` and intercepts its
  `emitFile`, so files are assigned by module, not by a predicted name.
- `libOutputPlugin` checks that every imported `_css.css` exists, strips virtual requests
  from CommonJS comments and writes the `_css.d.ts` shims.
- `css-modules.ts` keeps `output.cssModules.auto` away from `.vanilla.css` and `_css.css`.

## 6. Known limits

- Renaming and compiled-output detection depend on vanilla-extract internals (identifier
  format, `__recipe__`, `getDebugFileName`). The peer range stays open; `tests/conformance`
  and the CI compat job (lowest and latest Rsbuild and vanilla-extract) catch breaks.
- Bundleless mode depends on Rslib internals (plugin names, `libCssExtractLoader` and its
  `rootDir`, the `!=!` request shape, the externals result); the bundleless tests catch it.
- Rspack 2.3: CSS HMR reloads every stylesheet per edit and can race into a full reload;
  `shared` cannot be limited by layer; restoring a cache with more rules panics.
- Not tested: UMD and Module Federation output formats. Rslib limits are in `docs/rslib.md`.
- Windows: paths compare without regard to case and with either separator (`paths.ts`). A
  style file on another drive than the root gets a hash of its absolute path.

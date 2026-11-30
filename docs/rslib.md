# Component libraries with Rslib

The plugin supports Rslib in both **bundle** and **bundleless** mode. Consumers receive compiled JavaScript and CSS and need no vanilla-extract tooling. The examples below assume a library named `ui-kit`.

| Mode                     | Output layout                                 | Consumer CSS import                       | Tree-shaking / per-component CSS |
| ------------------------ | --------------------------------------------- | ----------------------------------------- | -------------------------------- |
| **Bundle**               | Single `dist/index.css` + bundled JS          | Consumer imports `ui-kit/index.css`       | All library CSS in one file      |
| **Bundleless** (`false`) | Per-module `<name>_css.js` + `<name>_css.css` | Imported automatically by `<name>_css.js` | Per-module CSS in cascade order  |

Rslib's default `output.target` is `'node'`, which emits no CSS. Set `output.target: 'web'` (or `output.emitCss: true`). Packages in `dependencies` stay external in the output (Rslib's `autoExternal`), while the plugin still bundles them during style-file evaluation.

## Bundle mode

```ts fixture="rslib-lib/rslib.config.ts"
// rslib.config.ts
import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [{ format: 'esm', bundle: true }],
  output: { target: 'web' },
  plugins: [pluginVanillaExtract()],
});
```

The CSS of every style file goes to `dist/index.css`, which the JavaScript does not import. Expose it in the library's `package.json`, and have consumers import `ui-kit/index.css` once:

```json fixture="rslib-lib/package.json"
{
  "exports": {
    ".": "./dist/index.js",
    "./index.css": "./dist/index.css"
  },
  "sideEffects": ["*.css"]
}
```

## Bundleless mode

With `bundle: false`, each style file becomes a module that exports its values and imports its CSS. The plugin detects the mode automatically; there is no extra option.

```ts fixture="rslib-bundleless-dts/rslib.config.ts"
// rslib.config.ts
import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [
    { format: 'esm', bundle: false, dts: true, output: { distPath: { root: './dist/esm' } } },
    {
      format: 'cjs',
      bundle: false,
      // .d.cts declarations next to the .cjs files: the <name>_css.d.cts shims re-export them.
      dts: { autoExtension: true },
      // Rslib's import.meta.url shim for CommonJS requires 'url': not for a web library.
      shims: { cjs: { 'import.meta.url': false } },
      output: { distPath: { root: './dist/cjs' } },
    },
  ],
  output: { target: 'web' },
  plugins: [pluginVanillaExtract()],
});
```

The output mirrors `src/`:

```
src/theme/theme.css.ts    ->  dist/esm/theme/theme_css.js     imports ./theme_css.css
                              dist/esm/theme/theme_css.css
                              dist/esm/theme/theme.css.d.ts
src/button/button.css.ts  ->  dist/esm/button/button_css.js   imports ../theme/theme_css.css, ./button_css.css
                              dist/esm/button/button_css.css  the button's rules only
```

- JavaScript is named `<name>_css.js`, not `<name>.css.js`: every vanilla-extract integration compiles `.css.js` files, also in `node_modules`, and would compile the output again. Imports inside the library are rewritten to the new names.
- CSS files are named `<name>_css.css`. A source file that would collide with an output name (`button_css.css` next to `button.css.ts`) is a build error.
- A file scope's CSS goes next to the style file that defines it when that file is an entry. Otherwise (outside Rslib's `outBase`, or left out of the entries) it goes to `_vanilla-extract/<name>-<hash>_css.css`. Each style module imports the CSS of every scope it uses, in cascade order, so consumers get each rule once.
- `output.cssModules.auto` does not apply to these CSS files.
- A style file that imports a compiled vanilla-extract library (built by `@vanilla-extract/rollup-plugin`) gets copies of the CSS files it used in `_vanilla-extract/`, imported in cascade order. A consumer that also imports that library gets those rules twice.

### Declarations

Declarations keep the source name (`button.css.d.ts`). With `dts` on, each `<name>_css.js` also gets a `<name>_css.d.ts` shim that re-exports them. Next to `.cjs` output the shim is `<name>_css.d.cts` and needs `<name>.css.d.cts`, which Rslib writes only with `dts: { autoExtension: true }` (as above; the build warns without it). The same applies to `.mjs` output in a `"type": "commonjs"` package. The shims expect the declarations next to the JavaScript (no `dts.distPath`).

### package.json

Expose the style modules under their source names, and list everything with side effects:

```json fixture="rslib-bundleless/package.json"
{
  "exports": {
    ".": { "types": "./dist/esm/index.d.ts", "import": "./dist/esm/index.js", "require": "./dist/cjs/index.cjs" },
    "./*.css": { "types": "./dist/esm/*.css.d.ts", "import": "./dist/esm/*_css.js", "require": "./dist/cjs/*_css.cjs" },
    "./*": { "types": "./dist/esm/*.d.ts", "import": "./dist/esm/*.js", "require": "./dist/cjs/*.cjs" }
  },
  "sideEffects": ["*.css", "*_css.js", "*_css.cjs", "./dist/esm/index.js", "./dist/cjs/index.cjs"]
}
```

Consumers import `ui-kit/theme/theme.css` and get `theme_css.js` with the source's types, under TypeScript's `bundler`, `node16`, and `nodenext` resolution. `sideEffects` must also list each module that imports a style file only for its side effect (such as an entry that imports a file with only `globalStyle()` calls); otherwise a consumer drops it with its CSS.

### Consumers

- Bundlers need nothing beyond CSS imports from JavaScript, also with this plugin, `@vanilla-extract/vite-plugin`, or `@vanilla-extract/webpack-plugin` in the consumer.
- Node cannot load the `.css` imports. Bundle the library in server and test builds (in Rstest: `output.bundleDependencies: ['ui-kit']`), or stub `.css` with a loader hook or Jest's `moduleNameMapper`.

## Limitations

In bundleless mode, `output.injectStyles` is not supported (it builds, but the CSS of shared style files is injected from generated chunks), and `rslib build --watch` is untested. Always clean `dist/` before publishing.

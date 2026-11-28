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

## Options

### `identifiers`

- Type: `'short' | 'debug' | ((args: { hash: string; debugId?: string; filePath: string; packageName?: string }) => string)`
- Default: `'debug'` in development, `'short'` in production

Same meaning as vanilla-extract's `identifiers` option. `'short'` class names
are the same as those of the official plugins (same file scope hash).

```ts
pluginVanillaExtract({ identifiers: 'short' });
```

## Differences from the official plugins

### Debug class names come from exports

The official plugins run a Babel transform to pass each variable name as a
debug id. This plugin names identifiers after the export that holds them, once
the style file has run. For exported values the result is the same;
the differences are:

| Code                                                 | Official                                            | This plugin                                               |
| ---------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| `export const root = style(...)`                     | `card_root__…`                                      | `card_root__…`                                            |
| `export const tone = styleVariants({ info })`        | `card_tone_info__…`                                 | `card_tone_info__…`                                       |
| `styleVariants({ '1/2': …, '0.5': … })`              | `card_width_1\/2__…` (escaped)                      | `card_width_1_2__…`, `card_width_0_5__…`                  |
| `export const [themeClass, vars] = createTheme(...)` | `theme_themeClass__…`                               | same; contract vars (`--color-brand__…`, `--foo__…`) kept |
| `export const accent = createVar()`                  | `--accent__…`                                       | `--accent__…`                                             |
| `recipe` base / variant / compound                   | `card_card__…` / `…_size_sm__…` / `…_compound_0__…` | same                                                      |
| `style({}, 'custom')`                                | `card_custom__…`                                    | `card_custom__…` (explicit ids are kept)                  |
| `export { root as alias }`                           | `card_root__…`                                      | `card_root__…`                                            |
| `const internal = style(...)` (not exported)         | `card_internal__…`                                  | `card__…` (file name, no variable name)                   |
| `export default style(...)`                          | `card_default__…`                                   | `card__…` (file name, no variable name)                   |
| `export const list = [style(...)]`                   | `card_list__…`                                      | `card_list_0__…`                                          |

Production builds (`'short'`) are not affected.

### Style files are evaluated in an isolated pipeline

Modules imported by a `.css.ts` file are compiled by the plugin's own rules
(TypeScript/JavaScript with a minimal SWC config, JSON unchanged, everything else
as an asset URL), not by your loaders or other plugins' rules. As a result:

- an import that needs a custom loader (an `.svg` as a React component, YAML, ...)
  is treated as an asset and yields its URL;
- a plain CSS side-effect import inside a `.css.ts` file (`import './reset.css'`)
  does not reach the output. The official plugins behave the same way.

Top-level `await` is not supported in `.css.ts` files.

## Credits

Parts of this plugin are ported from [vanilla-extract](https://github.com/vanilla-extract-css/vanilla-extract)
(MIT, Copyright (c) 2021 SEEK): the module serializer, `addFileScope`, the CSS
serialization scheme and `getDebugFileName`. See
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

# Draft: CssExtractRspackPlugin HMR race when a CSS module is replaced (not filed)

Status: draft for web-infra-dev/rspack, not filed. Versions: @rspack/core 2.3.4,
@rsbuild/core 2.3.5, Chromium 159 (Playwright 1.65.1), Linux.

## Summary

When an HMR update removes an extracted CSS module and adds another one (the
module that imports CSS now imports a different request), the removed module's
`module.hot.dispose` handler calls `cssReload()`. 50 ms later that clones and
replaces every `<link>` of the page (`reloadAll`). If the next update arrives in
that window, `reloadAll` also replaces the `<link>` that the chunk-level handler
(`__webpack_require__.hmrC.miniCss`) has just created for that update. When the
update is applied, `extractCssApplyHandler.apply` runs
`extractCssNewTags[i].sheet.disabled = false` on the replaced element, whose
`sheet` is now `null`:

```
[rsbuild] HMR update failed, performing full reload: TypeError: Cannot set properties of null (setting 'disabled')
    at Object.apply (index.js:873)   // extractCssApplyHandler
```

Even without the error, every such update refetches all stylesheets of the page.

CSS-in-JS integrations that put a content hash in the CSS request run into this
on every style edit: `@vanilla-extract/webpack-plugin` (`?source=` request) and
`rsbuild-plugin-vanilla-extract`. In our runs of 10 rounds of two back-to-back
edits each, 9 rounds (webpack plugin) and 10 rounds (rsbuild plugin) ended in a
full reload; the same edits to a plain `.css` file ended in none.

## Reproduction (no plugin)

`rsbuild.config.mjs`:

```js
import { defineConfig } from '@rsbuild/core';
export default defineConfig({ source: { entry: { index: './src/index.js' } } });
```

`src/box.css`:

```css
.box { padding: 1px; }
```

`src/cls.js` (the CSS request changes with every edit):

```js
import './box.css?v=1';
export const n = 1;
```

`src/index.js`:

```js
import { n } from './cls.js';
if (import.meta.webpackHot) import.meta.webpackHot.accept();
let el = document.getElementById('box');
if (!el) {
  el = document.createElement('div');
  el.id = 'box';
  el.className = 'box';
  document.body.append(el);
}
el.dataset.n = n;
```

Steps: `rsbuild dev`, open the page, then repeatedly write `padding: <n>px` to
`box.css` and `?v=<n>` to `cls.js`, each time as soon as the page shows the
previous padding (a Playwright loop: write both files, `waitForFunction` on the
computed padding, repeat).

Observed over 80 edits in 3 sessions:

| Variant | "[HMR] Reload all CSS" | Full reloads (TypeError) |
| --- | --- | --- |
| `import './box.css?v=<n>'` (request changes) | on every edit | 2 |
| `import './box.css'` (same request) | never | 0 |

The trigger is timing dependent; slowing down stylesheet responses or editing
several files at once makes it more frequent.

## Where

- `@rspack/core/dist/cssExtractLoader.js` `hotLoader`: `module.hot.dispose(() => cssReload())`
  for every extracted module, including one that is being removed.
- `@rspack/core/dist/cssExtractHmr.js` `reloadAll` / `updateCss`: clones every `<link>`
  that is not `visited` and removes the original on load, including links the
  chunk handler created and is still waiting to enable.
- Runtime `extractCssApplyHandler.apply`: assumes every tag in `extractCssNewTags`
  is still attached and has a `sheet`.

## Suggested fix

1. Guard the apply handler: skip new tags that are no longer connected or have no
   `sheet` (`if (tag.sheet) tag.sheet.disabled = false`), and look the chunk's
   current `<link>` up again by `data-href` if the tag was replaced.
2. Do not let `updateCss` / `reloadAll` touch links the chunk handler owns while
   an update is in flight (mark them, e.g. set `visited` or a data attribute on
   tags created by `extractCssCreateStylesheet`).
3. Optionally, skip `cssReload()` in `dispose` when the module is removed rather
   than replaced: the chunk handler (`miniCss.c` / `miniCss.r`) already swaps the
   stylesheet of every chunk whose extracted CSS changed, so a page-wide reload
   adds only refetches.

## Plugin-side mitigation (not implemented)

The virtual CSS request of `rsbuild-plugin-vanilla-extract` must name its CSS by
hash (a stable request is either rebuilt by Rspack before `importModule` is
available or can serve stale CSS from a cache; see the plugin README), so the
module is replaced on every style edit. Options that keep that design:

- Development only: inject the virtual CSS with a `<style>` element from JavaScript
  (as Rsbuild's `output.injectStyles` does, but only for `*.vanilla.css`). Removing
  a module then removes its own `<style>`; no `<link>` is reloaded. Cost: a flash of
  unstyled content on first load in development, and the order between injected
  and extracted CSS differs from production.
- A loader placed after CssExtractRspackPlugin's on `*.vanilla.css` that drops the
  `cssReload()` call from the generated dispose handler (point 3 above, done on the
  plugin side). It relies on the shape of CssExtractRspackPlugin's generated code
  and would have to follow its changes.

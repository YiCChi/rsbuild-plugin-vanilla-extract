// `output.cssModules.auto` must never make vanilla-extract CSS a CSS Module: class names
// are vanilla-extract's, and css-loader would hash them again. css-loader tests `auto`
// against the module's match resource when the loader context shows one (webpack), else
// against its resource: in Rspack, the style file itself for the virtual CSS modules of an
// Rsbuild app, `<file>.vanilla.css` for the modules Rslib's extraction loader builds from
// them (lib-css.ts), and `<name>_css.css` for Rslib bundleless output files (in a consumer
// that uses this plugin). A style file never reaches css-loader otherwise.
import type { Rspack } from '@rsbuild/core';

import { SCRIPT_EXT_PATTERN } from './constants';
import { VIRTUAL_CSS_SUFFIX_SOURCE } from './css-request';
import { loadersOf } from './rules';

/** Paths css-loader must treat as global CSS whatever `modules.auto` says. */
const NEVER_CSS_MODULES: RegExp = new RegExp(
  `${VIRTUAL_CSS_SUFFIX_SOURCE}(?:$|[?#])|_css\\.css$|\\.css\\.${SCRIPT_EXT_PATTERN}(?:$|[?#])`,
);

type Auto = boolean | RegExp | ((resourcePath: string, resourceQuery: string, resourceFragment: string) => boolean);

const guarded = new WeakSet<object>();

/**
 * `auto` that leaves `NEVER_CSS_MODULES` out; `true` / `false` as they are.
 * `undefined` enables CSS Modules for every file in css-loader, so guard it too.
 */
export function autoWithout(auto: unknown): unknown {
  let out: unknown = auto;
  if (auto === undefined) {
    out = (p: string) => !NEVER_CSS_MODULES.test(p);
  } else if (auto instanceof RegExp) {
    out = (p: string) => {
      auto.lastIndex = 0;
      return !NEVER_CSS_MODULES.test(p) && auto.test(p);
    };
  } else if (typeof auto === 'function' && !guarded.has(auto)) {
    const fn = auto as Exclude<Auto, boolean | RegExp>;
    out = (p: string, q: string, f: string) => !NEVER_CSS_MODULES.test(p) && fn(p, q, f);
  }
  if (typeof out === 'function') guarded.add(out);
  return out;
}

const CSS_LOADER_PATH = /[\\/]css-loader[\\/]/;

/** Rewrites `modules` / `modules.auto` of every css-loader in `rules`. Returns how many it changed. */
export function guardCssModules(rules: Rspack.RuleSetRules | undefined): number {
  let changed = 0;
  for (const { loader, options } of loadersOf(rules)) {
    if (!CSS_LOADER_PATH.test(loader)) continue;
    if (!options || typeof options !== 'object' || Array.isArray(options)) continue;
    const opts = options as { modules?: unknown };
    const modules = opts.modules;
    if (modules === false || modules === undefined) continue;
    if (modules === true) {
      opts.modules = { auto: autoWithout(undefined) };
      changed++;
      continue;
    }
    if (typeof modules === 'string') {
      opts.modules = { mode: modules, auto: autoWithout(undefined) };
      changed++;
      continue;
    }
    if (typeof modules === 'object') {
      const m = modules as { auto?: unknown };
      const next = autoWithout(m.auto);
      if (next !== m.auto) {
        m.auto = next;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Whether a css-loader in `rules` has `url: false` (`tools.cssLoader.url`). The plugin
 * writes the URLs of assets that style files use as paths relative to the source file,
 * for css-loader to resolve and emit; with URL handling off they stay unresolved.
 * Rsbuild's guide sets it for @vanilla-extract/webpack-plugin.
 */
export function hasCssLoaderUrlFalse(rules: Rspack.RuleSetRules | undefined): boolean {
  for (const { loader, options } of loadersOf(rules)) {
    if (CSS_LOADER_PATH.test(loader) && (options as { url?: unknown } | undefined)?.url === false) {
      return true;
    }
  }
  return false;
}

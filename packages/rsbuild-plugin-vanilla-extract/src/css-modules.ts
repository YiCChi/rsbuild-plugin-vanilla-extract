// `output.cssModules.auto` must never make vanilla-extract CSS a CSS Module: class names
// are vanilla-extract's, and css-loader would hash them again. css-loader tests `auto`
// against the module's match resource when the loader context shows one (webpack), else
// against its resource: in Rspack, the style file itself for the virtual CSS modules of an
// Rsbuild app, `<file>.vanilla.css` for the modules Rslib's extraction loader builds from
// them (lib-css.ts), and `<name>_css.css` for Rslib bundleless output files (in a consumer
// that uses this plugin). A style file never reaches css-loader otherwise.
import type { Rspack } from '@rsbuild/core';

import { VIRTUAL_CSS_SUFFIX_SOURCE } from './css-request';

/** Paths css-loader must treat as global CSS whatever `modules.auto` says. */
const NEVER_CSS_MODULES: RegExp = new RegExp(
  `${VIRTUAL_CSS_SUFFIX_SOURCE}(?:$|[?#])|_css\\.css$|\\.css\\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)(?:$|[?#])`,
);

type Auto = boolean | RegExp | ((resourcePath: string, resourceQuery: string, resourceFragment: string) => boolean);

const guarded = new WeakSet<object>();

/** `auto` that leaves `NEVER_CSS_MODULES` out; `true` / `false` / undefined as they are. */
export function autoWithout(auto: unknown): unknown {
  let out: unknown = auto;
  if (auto instanceof RegExp) {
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

/** Rewrites `modules.auto` of every css-loader in `rules`. Returns how many it changed. */
export function guardCssModules(rules: Rspack.RuleSetRules | undefined): number {
  let changed = 0;
  const visitUse = (use: unknown): void => {
    if (Array.isArray(use)) {
      for (const u of use) visitUse(u);
      return;
    }
    if (!use || typeof use !== 'object') return;
    const u = use as { loader?: unknown; options?: unknown };
    if (typeof u.loader !== 'string' || !CSS_LOADER_PATH.test(u.loader)) return;
    const modules = (u.options as { modules?: unknown } | undefined)?.modules;
    if (!modules || typeof modules !== 'object') return;
    const m = modules as { auto?: unknown };
    const next = autoWithout(m.auto);
    if (next !== m.auto) {
      m.auto = next;
      changed++;
    }
  };
  const visit = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const rule of list) {
      if (!rule || typeof rule !== 'object') continue;
      const r = rule as { use?: unknown; loader?: unknown; options?: unknown; oneOf?: unknown; rules?: unknown };
      visitUse(r.use);
      if (r.loader) visitUse({ loader: r.loader, options: r.options });
      visit(r.oneOf);
      visit(r.rules);
    }
  };
  visit(rules);
  return changed;
}

/**
 * Whether a css-loader in `rules` has `url: false` (`tools.cssLoader.url`). The plugin
 * writes the URLs of assets that style files use as paths relative to the source file,
 * for css-loader to resolve and emit; with URL handling off they stay unresolved.
 * Rsbuild's guide sets it for @vanilla-extract/webpack-plugin.
 */
export function hasCssLoaderUrlFalse(rules: Rspack.RuleSetRules | undefined): boolean {
  const visitUse = (use: unknown): boolean => {
    if (Array.isArray(use)) return use.some(visitUse);
    if (!use || typeof use !== 'object') return false;
    const u = use as { loader?: unknown; options?: unknown };
    if (typeof u.loader !== 'string' || !CSS_LOADER_PATH.test(u.loader)) return false;
    return (u.options as { url?: unknown } | undefined)?.url === false;
  };
  const visit = (list: unknown): boolean => {
    if (!Array.isArray(list)) return false;
    return list.some((rule) => {
      if (!rule || typeof rule !== 'object') return false;
      const r = rule as { use?: unknown; loader?: unknown; options?: unknown; oneOf?: unknown; rules?: unknown };
      return (
        visitUse(r.use) ||
        (!!r.loader && visitUse({ loader: r.loader, options: r.options })) ||
        visit(r.oneOf) ||
        visit(r.rules)
      );
    });
  };
  return visit(rules);
}

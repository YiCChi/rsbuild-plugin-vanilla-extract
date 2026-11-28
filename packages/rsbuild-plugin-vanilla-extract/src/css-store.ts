// CSS of each file scope by content hash, one map per Rspack compiler (one per Rsbuild
// environment and instance). The main loader writes an entry before it returns the
// import of `<scope>.vanilla.css!=!css-loader.js?...&hash=<h>`; the CSS loader reads it.
//
// Pruning (after each compilation): in watch mode Rspack rebuilds the modules of the
// previous compilation whose dependencies changed *before* the main loaders run, and
// at that point the CSS loader cannot evaluate anything ("Module executor stopped").
// So the entries every virtual CSS module of the last successful compilation names must
// survive until the next compilation is done. After a successful compilation, everything
// else goes. A failed compilation prunes nothing: its graph may be partial, and the
// next build can still rebuild modules of the last successful one.
import type { Rspack } from '@rsbuild/core';
import { CSS_LOADER } from './constants';

type Store = WeakMap<object, Map<string, string>>;
const KEY = Symbol.for('rsbuild-plugin-vanilla-extract.css');
type GlobalWithCss = typeof globalThis & { [KEY]?: Store };

function stores(): Store {
  const g = globalThis as GlobalWithCss;
  g[KEY] ??= new WeakMap();
  return g[KEY];
}

/** The CSS map of `compiler` (the loader context's `_compiler`, or the plugin's compiler). */
export function cssStore(compiler: object | undefined): Map<string, string> {
  if (!compiler) throw new Error('[vanilla-extract] loader context without compiler');
  const all = stores();
  let map = all.get(compiler);
  if (!map) {
    map = new Map();
    all.set(compiler, map);
  }
  return map;
}

const HASH_RE = /[?&]hash=([\w-]+)/;

/** Hashes named by the virtual CSS modules of a compilation. */
export function referencedHashes(compilation: Rspack.Compilation): Set<string> {
  const out = new Set<string>();
  for (const m of compilation.modules) {
    const id = m.identifier();
    const at = id.indexOf(`${CSS_LOADER}?`);
    if (at === -1) continue;
    const hash = HASH_RE.exec(id.slice(at + CSS_LOADER.length))?.[1];
    if (hash) out.add(hash);
  }
  return out;
}

export interface PruneResult {
  entries: number;
  bytes: number;
  removed: number;
}

/** Keep only `keep` in `map`. */
export function prune(map: Map<string, string>, keep: Set<string>): PruneResult {
  let removed = 0;
  for (const hash of map.keys()) {
    if (!keep.has(hash)) {
      map.delete(hash);
      removed++;
    }
  }
  let bytes = 0;
  for (const css of map.values()) bytes += css.length;
  return { entries: map.size, bytes, removed };
}

const debug = () => /\bstore\b/.test(process.env.RSBUILD_VANILLA_EXTRACT_DEBUG ?? '');

/** Rspack plugin that prunes the compiler's CSS map after each successful compilation. */
export function cssStorePlugin(label: string): Rspack.RspackPluginInstance {
  return {
    apply(compiler) {
      compiler.hooks.done.tap('rsbuild-plugin-vanilla-extract:css-store', (stats) => {
        const map = cssStore(compiler);
        if (stats.hasErrors()) return;
        const r = prune(map, referencedHashes(stats.compilation));
        // Test hook, not a public API: tests/e2e reads it to bound the store size.
        if (debug())
          process.stderr.write(
            `[vanilla-extract] css store ${label}: entries=${r.entries} bytes=${r.bytes} removed=${r.removed}\n`,
          );
      });
    },
  };
}

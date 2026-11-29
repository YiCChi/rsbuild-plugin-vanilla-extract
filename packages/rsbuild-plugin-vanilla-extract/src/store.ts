// Per-environment state shared between the plugin (Node side), the loaders and
// the code executed by importModule (through `globalThis[STORE_NAME]`).
import { createRequire } from 'node:module';
import path from 'node:path';
import { STORE_NAME } from './constants';
import type { IdentifierOption } from './types';

export type VeRequire = (id: string) => unknown;

/**
 * One entry per environment, keyed by a hash of the package name, the environment name and
 * what changes evaluation (index.ts `storeKey`); removed when the last compiler using it closes.
 */
export interface EnvironmentStore {
  identifiers: IdentifierOption;
  /** Project root (Rsbuild's rootPath). */
  root: string;
  /** Package name given to the project's style files (from `<root>/package.json`). */
  packageName: string;
  /**
   * Loads `@vanilla-extract/css` (and its subpaths) and Node builtins, for the eval
   * layer and for the loader's own transformCss: one VE instance per environment.
   */
  require: VeRequire;
  /** Loads the packages of the `externals` option, resolved from the project root. */
  requireExternal: VeRequire;
  /** Rslib bundleless output with CSS (lib-css.ts): Rslib's root of the output tree. */
  lib?: { rootDir: string };
  /**
   * Collectors the eval layer pushed onto @vanilla-extract/css/adapter's stack and has not
   * popped yet (`?ve-setup` / `?ve-teardown`). Non-zero after an evaluation only when the
   * style file threw in between: `evaluateStyleFile` pops those.
   */
  pushedAdapters?: number;
  /** The same for file scopes the plugin set around style files (file-scope.ts `counter`). */
  pushedFileScopes?: number;
}

type GlobalWithStore = typeof globalThis & { [STORE_NAME]?: Record<string, EnvironmentStore> };

export function environmentStores(): Record<string, EnvironmentStore> {
  const g = globalThis as GlobalWithStore;
  g[STORE_NAME] ??= {};
  return g[STORE_NAME];
}

// Compilers using each key, across every instance of the plugin in this process: several
// Rsbuild instances of one project (two dev servers, builds run side by side) share an
// entry, which goes when the last of their compilers closes.
const REFS = Symbol.for('rsbuild-plugin-vanilla-extract.store-refs');
type GlobalWithRefs = typeof globalThis & { [REFS]?: Map<string, number> };
function refs(): Map<string, number> {
  const g = globalThis as GlobalWithRefs;
  g[REFS] ??= new Map();
  return g[REFS];
}

/**
 * The entry of `key` as configured: the one in the store when another instance's compiler
 * holds it (same key, same contents), else `entry`, which goes into the store.
 */
export function registerEnvironmentStore(key: string, entry: EnvironmentStore): EnvironmentStore {
  const stores = environmentStores();
  stores[key] ??= entry;
  return stores[key];
}

/**
 * A compiler starts using `key`: the entry is put back if the last holder released it in
 * between (the same instance building again). Returns the release, which runs once.
 */
export function acquireEnvironmentStore(key: string, entry: EnvironmentStore): () => void {
  const stores = environmentStores();
  stores[key] ??= entry;
  const counts = refs();
  counts.set(key, (counts.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (counts.get(key) ?? 1) - 1;
    if (left > 0) {
      counts.set(key, left);
      return;
    }
    counts.delete(key);
    delete stores[key];
  };
}

export function getEnvironmentStore(key: string): EnvironmentStore {
  const store = environmentStores()[key];
  if (!store) throw new Error(`[vanilla-extract] plugin state missing for environment key "${key}"`);
  return store;
}

/**
 * `require` rooted where `@vanilla-extract/css` resolves: the project root first,
 * then the plugin's own location (e.g. a hoisted install).
 */
export function resolveVanillaExtract(
  root: string,
  fallbackFrom: string,
): { require: NodeJS.Require; version: string; exports: unknown } {
  const tried: string[] = [];
  for (const from of [path.join(root, 'package.json'), fallbackFrom]) {
    const req = createRequire(from);
    try {
      const { version, exports } = req('@vanilla-extract/css/package.json') as { version: string; exports?: unknown };
      return { require: req, version, exports };
    } catch {
      tried.push(path.dirname(from));
    }
  }
  throw new Error(
    `[vanilla-extract] Cannot resolve "@vanilla-extract/css" from ${tried.join(' or ')}. Install it in your project: pnpm add @vanilla-extract/css`,
  );
}

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pathPattern } from './paths';

// Loaders and runtime files are handed to Rspack by absolute path. They are
// resolved next to this module, so the same code works from `src/` (tests)
// and from the bundleless `dist/` output. (`new URL('./x', import.meta.url)`
// would be picked up by Rspack as an asset reference when building `dist/`.)
const here = path.dirname(fileURLToPath(import.meta.url));
const resolveHere = (relative: string): string => path.join(here, relative);

export const PLUGIN_NAME = 'rsbuild:vanilla-extract';
export const LAYER = 'vanilla-extract';
export const RUNTIME_DIR: string = resolveHere('./runtime');
export const ENTRY: string = resolveHere('./runtime/entry.js');
export const REGISTRY: string = resolveHere('./runtime/registry.js');
export const COLLECTOR: string = resolveHere('./runtime/collector.js');
export const LOADER: string = resolveHere('./loader.js');
export const CSS_LOADER: string = resolveHere('./css-loader.js');
export const LIB_CSS_LOADER: string = resolveHere('./lib-css.js');
// Rule conditions and comparisons against paths Rspack reports. A string condition is
// a case-sensitive prefix test; these compare the way the file system does, so that
// on Windows a drive letter or directory in another case, or `/` for `\`, still
// matches (see paths.ts).
export const RUNTIME_DIR_RE: RegExp = pathPattern(RUNTIME_DIR, { prefix: true });
export const ENTRY_RE: RegExp = pathPattern(ENTRY);
export const EVAL_SETUP = `${ENTRY}?ve-setup`;
export const EVAL_TEARDOWN = `${ENTRY}?ve-teardown`;
export const evalEntryRequest = (file: string): string => `${ENTRY}?ve-entry&file=${encodeURIComponent(file)}`;
// Per-environment state shared between the Node side and code executed by importModule.
export const STORE_NAME = '__RSBUILD_VANILLA_EXTRACT__';
export const STORE = `globalThis.${STORE_NAME}`;
export const storeExpr = (key: string): string => `${STORE}[${JSON.stringify(key)}]`;
export const SCRIPT_EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts'] as const;
export const SCRIPT_EXT_PATTERN = `(?:${SCRIPT_EXTS.join('|')})`;
// Kept as a RegExp literal because docs.test.ts reads this pattern from source.
export const CSS_TS: RegExp = /\.css\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const JS: RegExp = new RegExp(`\\.${SCRIPT_EXT_PATTERN}$`);

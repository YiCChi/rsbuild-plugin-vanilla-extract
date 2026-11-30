// Evaluates a style file in the eval layer and turns what it collected into
// renamed per-scope CSS. Shared by the main loader (exports) and the CSS loader
// (the CSS of one scope), so both see the same result for the same sources.
import path from 'node:path';

import type { Rspack } from '@rsbuild/core';
import type { FileScope } from '@vanilla-extract/css';

import { ENTRY, LAYER } from './constants';
import { cssResource } from './css-request';
import { type LibScopeContext, libEntries, linkedStyleFile } from './lib-css';
import { cssUrl, relativePosix } from './paths';
import {
  type EvalResult,
  type Processed,
  type ProcessedScope,
  processEvalResult,
  scopeKey,
  type VanillaCssApi,
} from './process';
import type { EnvironmentStore } from './store';

const ASSET_RE = /__ve_asset_([0-9a-f]+)_/;
const ASSET_GLOBAL_RE = new RegExp(ASSET_RE.source, 'g');
export const assetMarker = (abs: string): string => `__ve_asset_${Buffer.from(abs).toString('hex')}_`;
const fromHex = (h: string): string => Buffer.from(h, 'hex').toString();

export const replaceAssets = (s: string, fn: (abs: string) => string): string =>
  ASSET_RE.test(s) ? s.replace(ASSET_GLOBAL_RE, (_, h: string) => fn(fromHex(h))) : s;

export const matchAssets = (s: string): Array<{ index: number; length: number; abs: string }> =>
  ASSET_RE.test(s)
    ? [...s.matchAll(ASSET_GLOBAL_RE)].map((m) => ({
        index: m.index,
        length: m[0].length,
        abs: fromHex(m[1] as string),
      }))
    : [];

function friendlyError(err: unknown, file: string): unknown {
  const msg = String((err as Error | undefined)?.message ?? err);
  if (/await is only valid|top-level await|Top-level await/i.test(msg)) {
    return new Error(
      `[vanilla-extract] Top-level await is not supported in .css.ts files (${file}). Move the async work out of the style file.`,
      { cause: err },
    );
  }
  return err;
}

/** `@vanilla-extract/css` as seen by the eval layer: same `require`, same instance. */
function loadVanillaCss(store: EnvironmentStore): VanillaCssApi {
  const { transformCss } = store.require('@vanilla-extract/css/transformCss') as Pick<VanillaCssApi, 'transformCss'>;
  const { setAdapter, removeAdapter } = store.require('@vanilla-extract/css/adapter') as Omit<
    VanillaCssApi,
    'transformCss'
  >;
  return { transformCss, setAdapter, removeAdapter };
}

/**
 * Ends the file scopes and pops the collectors a failed evaluation left on
 * @vanilla-extract/css's stacks: the style file (or a module it imports, or the layer
 * guard) threw between `setFileScope` and `endFileScope`, `?ve-setup` and `?ve-teardown`.
 * Nothing when they never ran (a module failed to build). importModule runs the modules
 * synchronously, so no other evaluation is in between here.
 */
function releaseAdapters(store: EnvironmentStore): void {
  if (store.pushedFileScopes) {
    const { endFileScope } = store.require('@vanilla-extract/css/fileScope') as { endFileScope: () => void };
    for (; store.pushedFileScopes > 0; store.pushedFileScopes--) endFileScope();
  }
  if (!store.pushedAdapters) return;
  const { removeAdapter } = loadVanillaCss(store);
  for (; store.pushedAdapters > 0; store.pushedAdapters--) removeAdapter();
}

class RuntimeRuleNotAppliedError extends Error {
  override name = 'RuntimeRuleNotAppliedError';
}

/**
 * Throws unless `result` is what `runtime/entry.js?ve-entry` exports when the plugin's
 * runtime rule compiled it. Without that rule, the entry is its empty placeholder.
 */
export function assertEvalResult(result: unknown, file: string): asserts result is EvalResult {
  const r = result as Partial<EvalResult> | undefined;
  if (r && typeof r.collector === 'object' && r.collector !== null && Array.isArray(r.registry)) return;
  throw new RuntimeRuleNotAppliedError(
    `[vanilla-extract] ${file} was evaluated without the plugin's runtime rule: runtime/entry.js was not compiled by it. The plugin recognizes its rules by a marker property; most likely another plugin replaced \`module.rules\` with copies that dropped it (a deep clone; copies made with spread or Object.assign keep it).`,
  );
}

export interface EvaluatedScope extends ProcessedScope {
  /** Resource of this scope's virtual CSS module. */
  resource: string;
}

export interface Evaluated extends Processed {
  result: EvalResult;
  scopes: EvaluatedScope[];
  /** Rslib bundleless output: where the scopes' CSS goes (lib-css.ts). */
  lib?: LibScopeContext;
}

/**
 * Runs `file` through `runtime/entry.js?ve-entry` in the eval layer (importModule
 * also records every module it reached as a dependency of the calling module),
 * then renames and transforms the collected CSS.
 */
export async function evaluateStyleFile(
  ctx: Rspack.LoaderContext<unknown>,
  file: string,
  store: EnvironmentStore,
): Promise<Evaluated> {
  let result: unknown;
  try {
    result = await ctx.importModule(`${ENTRY}?ve-entry&file=${encodeURIComponent(file)}`, { layer: LAYER });
  } catch (err) {
    throw friendlyError(err, file);
  } finally {
    releaseAdapters(store);
  }
  assertEvalResult(result, relativePosix(store.root, file));
  const { root, packageName } = store;
  const lib: LibScopeContext | undefined = store.lib
    ? { file, root, packageName, rootDir: store.lib.rootDir, entries: await libEntries(ctx) }
    : undefined;
  const resources = new Map<string, { resource: string; dir: string }>();
  const scopeResource = (fileScope: FileScope) => {
    const k = scopeKey(fileScope);
    let entry = resources.get(k);
    if (!entry) {
      const resource = lib && !linkedStyleFile(fileScope, lib) ? file : cssResource(fileScope, file, root, packageName);
      entry = { resource, dir: path.dirname(resource) };
      resources.set(k, entry);
    }
    return entry;
  };
  const processed = processEvalResult({
    result,
    identifiers: store.identifiers,
    packageName,
    ve: loadVanillaCss(store),
    // url()s are relative to the resource of the virtual CSS module that holds the scope's
    // CSS: in a bundleless library, the style file emits every scope that is not linked.
    rewriteCss: (s, fileScope) => replaceAssets(s, (abs) => cssUrl(scopeResource(fileScope).dir, abs)),
  });
  const scopes: EvaluatedScope[] = processed.scopes.map((s) => ({
    ...s,
    resource: scopeResource(s.fileScope).resource,
  }));
  return { result, ...processed, scopes, ...(lib ? { lib } : {}) };
}

// Evaluates a style file in the eval layer and turns what it collected into
// renamed per-scope CSS. Shared by the main loader (exports) and the CSS loader
// (the CSS of one scope), so both see the same result for the same sources.
import path from 'node:path';
import type { Rspack } from '@rsbuild/core';
import type { FileScope } from '@vanilla-extract/css';
import { ENTRY, LAYER } from './constants';
import { type EvalResult, type Processed, processEvalResult, type VanillaCssApi } from './process';
import type { EnvironmentStore } from './store';

export const toPosix = (p: string): string => p.split(path.sep).join('/');

export const ASSET_RE: RegExp = /__ve_asset_([0-9a-f]+)_/g;
export const assetMarker = (abs: string): string => `__ve_asset_${Buffer.from(abs).toString('hex')}_`;
export const fromHex = (h: string): string => Buffer.from(h, 'hex').toString();

/** Identity of a file scope, as used to group CSS. */
export const scopeKey = (fileScope: FileScope): string => `${fileScope.filePath}$$$${fileScope.packageName ?? ''}`;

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

export interface Evaluated extends Processed {
  result: EvalResult;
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
  let result: EvalResult;
  try {
    result = await ctx.importModule<EvalResult>(`${ENTRY}?ve-entry&file=${encodeURIComponent(file)}`, {
      layer: LAYER,
    });
  } catch (err) {
    throw friendlyError(err, file);
  }
  const processed = processEvalResult({
    result,
    identifiers: store.identifiers,
    packageName: store.packageName,
    ve: loadVanillaCss(store),
    rewriteCss: (s, fileScope) => {
      const dir = path.dirname(path.resolve(store.root, fileScope.filePath));
      return s.replace(ASSET_RE, (_, h: string) => {
        const rel = toPosix(path.relative(dir, fromHex(h)));
        return rel.startsWith('.') ? rel : `./${rel}`;
      });
    },
  });
  return { result, ...processed };
}

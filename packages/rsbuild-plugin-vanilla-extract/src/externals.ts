// Externals of the eval layer. importModule runs the layer's code in the build process,
// where it has no `require` or `import`: the plugin's own externals load through the
// environment store, and everything else is bundled into the layer.
//
// Cost matters here: Rspack matches string, RegExp and request-map externals in native
// code, but calls into JavaScript once per request for every function external (and for
// every `byLayer` function or RegExp branch). Rslib's autoExternal gives 60+ RegExps, so
// wrapping each item in its own function made library builds 25-50x slower. The output
// keeps native items native and joins each run of RegExp / function items into one
// function: at most one JavaScript call per request and run.
import { builtinModules, isBuiltin } from 'node:module';

import type { Rspack } from '@rsbuild/core';

import { LAYER, STORE } from './constants';

type ExternalItem = Rspack.ExternalItem;
type ExternalsFunction = Extract<ExternalItem, (...args: never[]) => unknown>;
type ExternalData = Parameters<ExternalsFunction>[0];
type ExternalCallback = Parameters<ExternalsFunction>[1];
type ExternalValue = Parameters<ExternalCallback>[1];
type ExternalType = Parameters<ExternalCallback>[2];

export type { ExternalData, ExternalsFunction, ExternalValue };

const isRequestMap = (item: ExternalItem): item is Record<string, ExternalValue> =>
  typeof item === 'object' && item !== null && !(item instanceof RegExp) && !('byLayer' in item);

/** Every spelling of the Node builtins (`fs`, `node:fs`, `node:test`, ...). */
export function builtinRequests(): string[] {
  const out = new Set<string>();
  for (const m of builtinModules) {
    for (const r of m.startsWith('node:') ? [m] : [m, `node:${m}`]) if (isBuiltin(r)) out.add(r);
  }
  return [...out];
}

/**
 * The requests @vanilla-extract/css answers (`.` and its subpath exports, without
 * patterns), from its package.json `exports`.
 */
export function vanillaCssRequests(exportsField: unknown): string[] {
  const keys = exportsField && typeof exportsField === 'object' ? Object.keys(exportsField) : [];
  const subpaths = keys.filter((k) => (k === '.' || k.startsWith('./')) && !k.includes('*') && !k.endsWith('.json'));
  const requests = subpaths.map((k) => (k === '.' ? '@vanilla-extract/css' : `@vanilla-extract/css/${k.slice(2)}`));
  return requests.length ? requests : ['@vanilla-extract/css'];
}

/**
 * The plugin's own externals, for the eval layer only: @vanilla-extract/css (the adapter
 * and file scope must be one instance) and Node builtins, loaded through the store of
 * environment `key`. A native lookup: no JavaScript call per request.
 */
export function ownExternals(key: string, requests: string[]): ExternalItem {
  const map: Record<string, string> = {};
  for (const r of requests) map[r] = `var ${STORE}[${JSON.stringify(key)}].require(${JSON.stringify(r)})`;
  return { byLayer: { [LAYER]: map } };
}

/** The `externals` option: requests the eval layer loads with Node's `require`. */
export type LayerExternalsOption = string | RegExp | Array<string | RegExp>;

const storeRequire = (key: string, request: string): string =>
  `var ${STORE}[${JSON.stringify(key)}].requireExternal(${JSON.stringify(request)})`;

/**
 * The `externals` option, for the eval layer only: a matching request is not bundled but
 * loaded by Node's `require` when the style file runs, through the environment store
 * (like @vanilla-extract/css), resolved from the project root. (An external module is one module per
 * request, shared by every importer, so it cannot resolve from each importer; the root
 * is what the app resolves too.) Strings are an exact-request native lookup; RegExps one
 * function that Rspack consults for requests of the eval layer only.
 */
export function optionExternals(key: string, option: LayerExternalsOption | undefined): ExternalItem[] {
  const items = option === undefined ? [] : ([] as Array<string | RegExp>).concat(option);
  const out: ExternalItem[] = [];
  const strings = items.filter((i): i is string => typeof i === 'string');
  const patterns = items.filter((i): i is RegExp => i instanceof RegExp);
  if (items.length !== strings.length + patterns.length)
    throw new Error('[vanilla-extract] `externals` takes strings and RegExps (or an array of them).');
  if (strings.length)
    out.push({ byLayer: { [LAYER]: Object.fromEntries(strings.map((r) => [r, storeRequire(key, r)])) } });
  if (patterns.length) {
    const fn: ExternalsFunction = (data, callback) => {
      const request = data.request;
      const hit =
        request !== undefined &&
        patterns.some((re) => {
          re.lastIndex = 0;
          const m = re.test(request);
          re.lastIndex = 0;
          return m;
        });
      if (hit) callback(undefined, storeRequire(key, request));
      else callback();
    };
    out.push({ byLayer: { [LAYER]: fn } });
  }
  return out;
}

/** A request map or string list for every layer but the eval layer (native lookup). */
const fencedMap = (map: Record<string, ExternalValue>): ExternalItem => ({
  byLayer: { [LAYER]: {}, default: map as ExternalItem },
});

/**
 * One function for a run of RegExp / function externals, with Rspack's semantics: a
 * RegExp that matches externalizes the request as is; a function's result (callback,
 * promise or, with one parameter, return value) ends the run unless it is undefined
 * (`false` too: Rspack then bundles the request). Nothing in the eval layer.
 */
/** Rewrites what a function external returned (see `fenceExternals`). */
export type ExternalResultMapper = (
  data: ExternalData,
  result: ExternalValue,
) => ExternalValue | Promise<ExternalValue>;

export function joinedExternal(
  items: (RegExp | ExternalsFunction)[],
  mapResult?: ExternalResultMapper,
): ExternalsFunction {
  return (data: ExternalData, callback: ExternalCallback) => {
    if (data.contextInfo?.issuerLayer === LAYER) return callback();
    const request = data.request;
    let i = 0;
    const next = (): void => {
      while (i < items.length) {
        const item = items[i++] as RegExp | ExternalsFunction;
        if (item instanceof RegExp) {
          item.lastIndex = 0;
          const hit = request !== undefined && item.test(request);
          item.lastIndex = 0;
          if (hit) {
            if (!mapResult || request === undefined) callback(undefined, request);
            else
              Promise.resolve(mapResult(data, request)).then(
                (r) => callback(undefined, r),
                (e: Error) => callback(e),
              );
            return;
          }
          continue;
        }
        let settled = false;
        const done = (err?: Error | null, result?: ExternalValue, type?: ExternalType): void => {
          if (settled) return;
          settled = true;
          if (err) callback(err);
          else if (result === undefined) next();
          else if (!mapResult) callback(undefined, result, type);
          else
            Promise.resolve(mapResult(data, result)).then(
              (r) => callback(undefined, r, type),
              (e: Error) => callback(e),
            );
        };
        const ret = (item as (d: ExternalData, cb: ExternalCallback) => unknown)(data, done);
        if (ret && typeof (ret as Promise<unknown>).then === 'function') {
          (ret as Promise<ExternalValue>).then(
            (r) => done(undefined, r),
            (e: Error) => done(e),
          );
        } else if (item.length === 1) done(undefined, ret as ExternalValue);
        return;
      }
      callback();
    };
    next();
  };
}

/**
 * `item` for every request except those issued from the eval layer, as one item.
 * Strings and request maps become native lookups; RegExps and functions a function;
 * an item with its own `byLayer` a `byLayer` function.
 */
export function fenceExternal(item: ExternalItem, mapResult?: ExternalResultMapper): ExternalItem {
  if (typeof item === 'string') return fencedMap({ [item]: item });
  if (isRequestMap(item)) return fencedMap(item);
  if (item instanceof RegExp || typeof item === 'function') return joinedExternal([item], mapResult);
  return { byLayer: (layer) => (layer === LAYER ? undefined : item) };
}

/**
 * Fence `externals` off the eval layer, keeping their order where it matters. Strings
 * and RegExps both externalize the request as is, with the default type, so within a
 * stretch of them their order does not change any result: the strings go into one
 * request map, the RegExps (and the function items after them, up to the next string)
 * into one function.
 */
export function fenceExternals(
  externals: Rspack.Externals | undefined,
  /** Applied to the results of function externals (Rslib bundleless: renamed style modules). */
  mapResult?: ExternalResultMapper,
): ExternalItem[] {
  const items: ExternalItem[] = externals === undefined ? [] : ([] as ExternalItem[]).concat(externals);
  const out: ExternalItem[] = [];
  let strings: Record<string, string> | undefined;
  let run: (RegExp | ExternalsFunction)[] = [];
  let runHasFunction = false;
  const flush = () => {
    if (strings) out.push(fencedMap(strings));
    if (run.length) out.push(joinedExternal(run, mapResult));
    strings = undefined;
    run = [];
    runHasFunction = false;
  };
  for (const item of items) {
    if (typeof item === 'string') {
      if (runHasFunction) flush();
      strings ??= {};
      if (!Object.hasOwn(strings, item)) strings[item] = item;
    } else if (item instanceof RegExp) {
      run.push(item);
    } else if (typeof item === 'function') {
      run.push(item);
      runHasFunction = true;
    } else {
      flush();
      out.push(fenceExternal(item, mapResult));
    }
  }
  flush();
  return out;
}

/** The externals of an environment: the plugin's own first (eval layer), then `externals`, fenced. */
export function layerExternals(
  own: ExternalItem | ExternalItem[],
  externals: Rspack.Externals | undefined,
  mapResult?: ExternalResultMapper,
): ExternalItem[] {
  return [...([] as ExternalItem[]).concat(own), ...fenceExternals(externals, mapResult)];
}

/** Rspack's ExternalsPlugin (`new rspack.ExternalsPlugin(type, externals)`), by shape. */
export function isExternalsPlugin(plugin: unknown): plugin is { name: string; externals: Rspack.Externals } {
  return (
    typeof plugin === 'object' &&
    plugin !== null &&
    (plugin as { name?: unknown }).name === 'ExternalsPlugin' &&
    'externals' in plugin
  );
}

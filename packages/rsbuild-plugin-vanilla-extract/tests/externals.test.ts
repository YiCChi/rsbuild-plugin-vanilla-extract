import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';

import type { Rspack } from '@rsbuild/core';
import { describe, expect, test } from '@rstest/core';

import { LAYER, STORE } from '../src/constants';
import {
  builtinRequests,
  fenceExternals,
  isExternalsPlugin,
  joinedExternal,
  layerExternals,
  optionExternals,
  ownExternals,
  vanillaCssRequests,
} from '../src/externals';

type Item = Rspack.ExternalItem;
type Fn = (data: unknown, cb: (err?: Error | null, value?: unknown, type?: string) => void) => unknown;

/**
 * Whether Rspack matches `item` without calling into JavaScript (see @rspack/core's
 * ExternalsPlugin#getRawExternalItem): strings, RegExps, request maps, and `byLayer`
 * objects whose branches are all request maps.
 */
function isNative(item: Item): boolean {
  if (typeof item === 'string' || item instanceof RegExp) return true;
  if (typeof item === 'function') return false;
  const byLayer = (item as { byLayer?: unknown }).byLayer;
  if (byLayer === undefined) return true;
  if (typeof byLayer !== 'object' || byLayer === null) return false;
  return Object.values(byLayer).every((b) => typeof b === 'object' && b !== null && !(b instanceof RegExp));
}
const jsCalls = (items: Item[]) => items.filter((i) => !isNative(i)).length;

const call = (fn: Item, request: string, issuerLayer: string | null = null) =>
  new Promise<{ value: unknown; type: unknown } | undefined>((resolve, reject) => {
    (fn as Fn)({ request, contextInfo: { issuer: '', issuerLayer } }, (err, value, type) =>
      err ? reject(err) : resolve(value === undefined ? undefined : { value, type }),
    );
  });

describe('the plugin’s own externals', () => {
  test('a native map for the eval layer only: @vanilla-extract/css subpaths and builtins', () => {
    const requests = [...vanillaCssRequests({ '.': {}, './adapter': {}, './package.json': {} }), ...builtinRequests()];
    const own = ownExternals('k', requests);
    expect(isNative(own)).toBe(true);
    const branches = (own as { byLayer: Record<string, Record<string, string>> }).byLayer;
    expect(Object.keys(branches)).toEqual([LAYER]);
    const map = branches[LAYER] as Record<string, string>;
    expect(map['@vanilla-extract/css']).toBe(`var ${STORE}["k"].require("@vanilla-extract/css")`);
    expect(map['@vanilla-extract/css/adapter']).toBe(`var ${STORE}["k"].require("@vanilla-extract/css/adapter")`);
    expect(map['@vanilla-extract/css/package.json']).toBeUndefined();
    for (const r of ['fs', 'node:fs', 'path', 'node:path', 'fs/promises', 'node:fs/promises'])
      expect(map[r]).toContain(r);
    for (const m of builtinModules.filter((m) => m.startsWith('node:'))) expect(map[m]).toBeTruthy();
  });

  test('subpaths come from the exports of @vanilla-extract/css 1.21', () => {
    const req = createRequire(path.join(process.cwd(), 'package.json'));
    const pkg = req('@vanilla-extract/css/package.json') as { exports: unknown };
    expect(vanillaCssRequests(pkg.exports)).toEqual(
      expect.arrayContaining([
        '@vanilla-extract/css',
        '@vanilla-extract/css/adapter',
        '@vanilla-extract/css/fileScope',
        '@vanilla-extract/css/transformCss',
        '@vanilla-extract/css/recipe',
        '@vanilla-extract/css/functionSerializer',
      ]),
    );
    expect(vanillaCssRequests(undefined)).toEqual(['@vanilla-extract/css']);
  });
});

describe('the externals option (eval layer only, loaded with Node require)', () => {
  test('strings: one native map for the eval layer, through requireExternal', () => {
    const items = optionExternals('k', ['tokens-pkg', 'addon']);
    expect(items).toHaveLength(1);
    expect(jsCalls(items)).toBe(0);
    const map = (items[0] as { byLayer: Record<string, Record<string, string>> }).byLayer;
    expect(Object.keys(map)).toEqual([LAYER]);
    expect(map[LAYER]).toEqual({
      'tokens-pkg': `var ${STORE}["k"].requireExternal("tokens-pkg")`,
      addon: `var ${STORE}["k"].requireExternal("addon")`,
    });
  });

  test('a single string, a single RegExp', () => {
    expect(optionExternals('k', 'tokens-pkg')).toHaveLength(1);
    expect(optionExternals('k', /^tokens/)).toHaveLength(1);
    expect(optionExternals('k', undefined)).toEqual([]);
    expect(optionExternals('k', [])).toEqual([]);
  });

  test('RegExps: one function, in the eval layer only, the request loaded as written', async () => {
    const items = optionExternals('k', ['a', /^tokens-pkg(\/|$)/g, /\.node$/]);
    expect(items).toHaveLength(2);
    const byLayer = (items[1] as { byLayer: Record<string, Item> }).byLayer;
    expect(Object.keys(byLayer)).toEqual([LAYER]);
    const fn = byLayer[LAYER] as Item;
    for (let i = 0; i < 2; i++) {
      expect(await call(fn, 'tokens-pkg/sub', LAYER)).toEqual({
        value: `var ${STORE}["k"].requireExternal("tokens-pkg/sub")`,
        type: undefined,
      });
    }
    expect(await call(fn, './build/addon.node', LAYER)).toBeTruthy();
    expect(await call(fn, 'other', LAYER)).toBeUndefined();
  });

  test('anything else is an error', () => {
    expect(() => optionExternals('k', [{}] as never)).toThrow(/strings and RegExps/);
  });

  test('after the plugin’s own externals, before the fenced output externals', () => {
    const own = [ownExternals('k', ['@vanilla-extract/css']), ...optionExternals('k', ['tokens-pkg'])];
    const all = layerExternals(own, ['react']);
    expect(all.slice(0, 2)).toEqual(own);
    expect(all).toHaveLength(3);
  });
});

describe('fenceExternals keeps native items native (performance guard)', () => {
  test('strings join into one native map; request maps stay native', () => {
    const out = fenceExternals(['a', 'b', 'a', { c: 'C', d: 'commonjs d' }, 'e']);
    expect(jsCalls(out)).toBe(0);
    expect(out).toEqual([
      { byLayer: { [LAYER]: {}, default: { a: 'a', b: 'b' } } },
      { byLayer: { [LAYER]: {}, default: { c: 'C', d: 'commonjs d' } } },
      { byLayer: { [LAYER]: {}, default: { e: 'e' } } },
    ]);
  });

  test('Rslib autoExternal (one RegExp per dependency): one function', () => {
    const deps = Array.from({ length: 117 }, (_, i) => new RegExp(`^dep${i}(?:$|/)`));
    expect(fenceExternals(deps)).toHaveLength(1);
    expect(jsCalls(layerExternals(ownExternals('k', ['@vanilla-extract/css']), deps))).toBe(1);
  });

  test('Rslib autoExternal for target node (builtins, then dependencies): one map, one function', () => {
    const builtins = ['assert', 'fs', 'path'];
    const items = [...builtins, /^node:/, 'module', ...Array.from({ length: 60 }, (_, i) => new RegExp(`^dep${i}`))];
    const out = fenceExternals(items);
    expect(out.map((i) => (isNative(i) ? 'native' : 'js'))).toEqual(['native', 'js']);
    expect(out[0]).toEqual({
      byLayer: { [LAYER]: {}, default: { assert: 'assert', fs: 'fs', path: 'path', module: 'module' } },
    });
  });

  test('a string after a function keeps its place', async () => {
    const out = fenceExternals([
      ({ request }: { request?: string }) => (request === 'a' ? 'FN' : undefined),
      'a',
    ] as never);
    expect(out.map((i) => (isNative(i) ? 'native' : 'js'))).toEqual(['js', 'native']);
  });

  test('runs of RegExp / function items join, in order', () => {
    const fn = () => undefined;
    const out = fenceExternals([/a/, fn, 'x', /b/, { y: 'Y' }, fn]);
    expect(out.map((i) => (isNative(i) ? 'native' : 'js'))).toEqual(['js', 'native', 'js', 'native', 'js']);
  });

  test('an item with its own byLayer becomes a byLayer function', async () => {
    const item = { byLayer: { foo: { a: 'A' } } };
    const [out] = fenceExternals(item) as [{ byLayer: (layer: string | null) => unknown }];
    expect(out.byLayer('foo')).toBe(item);
    expect(out.byLayer(null)).toBe(item);
    expect(out.byLayer(LAYER)).toBeUndefined();
  });

  test('nothing to fence', () => {
    expect(fenceExternals(undefined)).toEqual([]);
    expect(layerExternals('own' as Item, undefined)).toEqual(['own']);
  });
});

describe('joinedExternal has Rspack’s semantics', () => {
  test('RegExp: the request itself (g / y flags reset)', async () => {
    const fn = joinedExternal([/^a/g, /b$/y]);
    expect(await call(fn, 'a/x')).toEqual({ value: 'a/x', type: undefined });
    expect(await call(fn, 'a/y')).toEqual({ value: 'a/y', type: undefined });
    expect(await call(fn, 'xb')).toBeUndefined();
    expect(await call(fn, 'c')).toBeUndefined();
  });

  test('functions: callback (with type), promise, one-parameter return; first result wins', async () => {
    const fn = joinedExternal([
      ({ request }: { request?: string }, cb: (e?: Error, v?: string, t?: string) => void) =>
        request === 'cb' ? cb(undefined, 'CB', 'commonjs') : cb(),
      async ({ request }: { request?: string }) => (request === 'promise' ? 'P' : undefined),
      ((data: { request?: string }) => (data.request === 'sync' ? 'S' : undefined)) as never,
      /^sync|^last/,
    ] as never);
    expect(await call(fn, 'cb')).toEqual({ value: 'CB', type: 'commonjs' });
    expect(await call(fn, 'promise')).toEqual({ value: 'P', type: undefined });
    expect(await call(fn, 'sync')).toEqual({ value: 'S', type: undefined });
    expect(await call(fn, 'last')).toEqual({ value: 'last', type: undefined });
  });

  test('false ends the run (Rspack then bundles the request)', async () => {
    const fn = joinedExternal([
      (_: unknown, cb: (e?: Error, v?: boolean) => void) => cb(undefined, false),
      /x/,
    ] as never);
    expect(await call(fn, 'x')).toEqual({ value: false, type: undefined });
  });

  test('errors propagate', async () => {
    const fn = joinedExternal([async () => Promise.reject(new Error('boom'))] as never);
    await expect(call(fn, 'x')).rejects.toThrow('boom');
  });

  test('nothing for requests from the eval layer', async () => {
    let called = 0;
    const fn = joinedExternal([
      /./,
      () => {
        called++;
        return 'X';
      },
    ] as never);
    expect(await call(fn, 'anything', LAYER)).toBeUndefined();
    expect(called).toBe(0);
  });
});

test('ExternalsPlugin instances are recognized by shape', () => {
  expect(isExternalsPlugin({ name: 'ExternalsPlugin', externals: ['a'] })).toBe(true);
  expect(isExternalsPlugin({ name: 'DefinePlugin' })).toBe(false);
  expect(isExternalsPlugin(null)).toBe(false);
});

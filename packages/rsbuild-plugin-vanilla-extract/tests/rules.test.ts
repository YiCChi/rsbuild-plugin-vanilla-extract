import { describe, expect, test } from '@rstest/core';

import { loadersOf } from '../src/rules';

describe('loadersOf', () => {
  test('returns nothing for undefined or empty rules', () => {
    expect([...loadersOf(undefined)]).toEqual([]);
    expect([...loadersOf([])]).toEqual([]);
  });

  test('walks array use, nested array use, single-object use, loader shorthand, oneOf, and nested rules', () => {
    const aOpts = { a: 1 };
    const bOpts = { b: 2 };
    const cOpts = { c: 3 };
    const dOpts = { d: 4 };
    const eOpts = { e: 5 };
    const fOpts = { f: 6 };
    const rules = [
      '...',
      { use: [{ loader: 'a-loader', options: aOpts }, [{ loader: 'b-loader', options: bOpts }]] },
      { use: { loader: 'c-loader', options: cOpts } },
      { loader: 'd-loader', options: dOpts },
      {
        oneOf: [
          { use: 'bare-string-loader' },
          { use: [{ loader: 'e-loader', options: eOpts }] },
          { rules: [{ loader: 'f-loader', options: fOpts }] },
        ],
      },
    ];
    expect([...loadersOf(rules as never)]).toEqual([
      { loader: 'a-loader', options: aOpts },
      { loader: 'b-loader', options: bOpts },
      { loader: 'c-loader', options: cOpts },
      { loader: 'd-loader', options: dOpts },
      { loader: 'e-loader', options: eOpts },
      { loader: 'f-loader', options: fOpts },
    ]);
  });

  test('skip skips matching rules and all of their descendants', () => {
    const skipped = {
      use: [{ loader: 'skipped-direct', options: {} }],
      loader: 'skipped-shorthand',
      options: {},
      oneOf: [{ loader: 'skipped-oneOf', options: {} }],
      rules: [{ loader: 'skipped-nested', options: {} }],
    };
    const kept = { oneOf: [{ loader: 'kept-loader', options: { ok: true } }] };
    expect([...loadersOf([skipped, kept] as never, (r) => r === skipped)]).toEqual([
      { loader: 'kept-loader', options: { ok: true } },
    ]);
  });

  test('yielded options keep original object references for in-place mutation', () => {
    const useOpts = { modules: { auto: true } };
    const shorthandOpts = { modules: { auto: true } };
    const rules = [
      { use: { loader: 'css-loader', options: useOpts } },
      { loader: 'css-loader', options: shorthandOpts },
    ];
    for (const { options } of loadersOf(rules as never)) {
      (options as { modules: { auto: boolean } }).modules.auto = false;
    }
    expect(useOpts.modules.auto).toBe(false);
    expect(shorthandOpts.modules.auto).toBe(false);
  });
});

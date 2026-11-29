import type { Rspack } from '@rsbuild/core';
import { describe, expect, test } from '@rstest/core';

import { CSS_LOADER } from '../src/constants';
import { cssStore, cssStorePlugin, prune, referencedHashes } from '../src/css-store';

const mod = (id: string) => ({ identifier: () => id });
const compilation = (ids: string[]) => ({ modules: new Set(ids.map(mod)) }) as unknown as Rspack.Compilation;

describe('css store', () => {
  test('one map per compiler', () => {
    const a = {};
    const b = {};
    cssStore(a).set('h', 'x');
    expect(cssStore(a).get('h')).toBe('x');
    expect(cssStore(b).has('h')).toBe(false);
    expect(() => cssStore(undefined)).toThrow(/without compiler/);
  });

  test('referenced hashes come from virtual CSS module identifiers only', () => {
    const hashes = referencedHashes(
      compilation([
        `css|/app/src/a.css.ts.vanilla.css!=!${CSS_LOADER}?key=k&hash=AAAA-_aaaaaaaaaa!/app/src/a.css.ts`,
        `/rspack/cssExtractLoader.js!/app/src/b.css.ts.vanilla.css!=!${CSS_LOADER}?key=k&hash=BBBBbbbbbbbbbbbb&scope=x!/app/src/b.css.ts`,
        '/app/src/other.js?hash=NOTOURS',
        '/app/src/plain.css',
      ]),
    );
    expect([...hashes].sort()).toEqual(['AAAA-_aaaaaaaaaa', 'BBBBbbbbbbbbbbbb']);
  });

  test('prune keeps exactly the referenced entries', () => {
    const map = new Map([
      ['a', '1'],
      ['b', '22'],
      ['c', '333'],
    ]);
    expect(prune(map, new Set(['b', 'z']))).toEqual({ entries: 1, bytes: 2, removed: 2 });
    expect([...map.keys()]).toEqual(['b']);
  });

  const runDone = (hasErrors: boolean, ids: string[]) => {
    let done: ((stats: unknown) => void) | undefined;
    const compiler = { hooks: { done: { tap: (_: string, fn: (stats: unknown) => void) => (done = fn) } } };
    cssStorePlugin('web').apply(compiler as unknown as Rspack.Compiler);
    const map = cssStore(compiler);
    map.set('kept', 'a').set('stale', 'b');
    done?.({ hasErrors: () => hasErrors, compilation: compilation(ids) });
    return [...map.keys()];
  };
  const ref = `x.vanilla.css!=!${CSS_LOADER}?key=k&hash=kept!x`;

  test('after a successful compilation, unreferenced entries go', () => {
    expect(runDone(false, [ref])).toEqual(['kept']);
  });

  test('a failed compilation prunes nothing', () => {
    expect(runDone(true, [])).toEqual(['kept', 'stale']);
  });
});

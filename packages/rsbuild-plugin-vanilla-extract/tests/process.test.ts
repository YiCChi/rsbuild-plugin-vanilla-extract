// processEvalResult + serializeVanillaModule on real vanilla-extract output
// (through tests/helpers/evaluate.ts, which calls the loader's own functions).
import { describe, expect, test } from '@rstest/core';
import { globalStyle, style } from '@vanilla-extract/css';

import { inCascade, scopeKey } from '../src/process';
import { evaluate } from './helpers/evaluate';

const comp = () => {
  const a = style({ color: 'red' });
  const usedInSelector = style([a]);
  globalStyle(`${usedInSelector} span`, { color: 'green' });
  const neverUsed = style([a]);
  const parent = style({ selectors: { [`${usedInSelector} &`]: { color: 'blue' } } });
  return { usedInSelector, neverUsed, parent };
};

describe.each(['short', 'debug'] as const)('compositions (%s)', (identifiers) => {
  const e = evaluate(
    [{ filePath: 'src/comp.css.ts', source: 'export const usedInSelector; export const neverUsed', define: comp }],
    'app',
    {
      identifiers,
    },
  );
  const ns = e.ns['src/comp.css.ts'] ?? {};
  const [usedId, aClass] = e.rename(ns.usedInSelector).split(' ');
  const neverId = e.rename(ns.neverUsed).split(' ')[0];

  test('a composition used in a selector keeps its class in the export', () => {
    expect(e.css).toContain(`.${usedId} span {`);
    expect(e.code).toContain(`export var usedInSelector = "${usedId} ${aClass}";`);
  });

  test('a composition never used in a selector is stripped from the export', () => {
    expect(e.css).not.toContain(neverId);
    expect(e.code).toContain(`export var neverUsed = "${aClass}";`);
  });
});

test('debug names of compositions', () => {
  const e = evaluate(
    [{ filePath: 'src/comp.css.ts', source: 'export const usedInSelector; export const neverUsed', define: comp }],
    'app',
  );
  expect(e.code).toMatch(/export var usedInSelector = "comp_usedInSelector__\w+ comp__\w+";/);
  expect(e.code).toMatch(/export var neverUsed = "comp__\w+";/);
});

describe('CSS files of compiled output in the cascade', () => {
  const scopes = [
    { at: 0, id: 'a' },
    { at: 2, id: 'b' },
    { at: 5, id: 'c' },
  ];
  const ids = (out: Array<{ id: string } | string>) => out.map((x) => (typeof x === 'string' ? x : x.id));

  test('each file before the scopes collected after it was imported', () => {
    const compiled = [
      { at: 0, files: ['/k/theme.css'] },
      { at: 1, files: ['/k/button.css'] },
      { at: 2, files: ['/k/plain.css'] },
      { at: 6, files: ['/k/late.css'] },
    ];
    expect(ids(inCascade(scopes, compiled))).toEqual([
      '/k/theme.css',
      'a',
      '/k/button.css',
      '/k/plain.css',
      'b',
      'c',
      '/k/late.css',
    ]);
  });

  test('a file imported twice comes once, at its first place', () => {
    const compiled = [
      { at: 0, files: ['/k/theme.css', '/k/button.css'] },
      { at: 3, files: ['/k/theme.css', '/k/card.css'] },
    ];
    expect(ids(inCascade(scopes, compiled))).toEqual(['/k/theme.css', '/k/button.css', 'a', 'b', '/k/card.css', 'c']);
  });

  test('no compiled output, or no scopes', () => {
    expect(ids(inCascade(scopes, undefined))).toEqual(['a', 'b', 'c']);
    expect(ids(inCascade([], [{ at: 0, files: ['/k/x.css'] }]))).toEqual(['/k/x.css']);
  });
});

test('scopeKey formats filePath and optional packageName', () => {
  expect(scopeKey({ filePath: 'src/a.css.ts', packageName: 'app' })).toBe('src/a.css.ts$$$app');
  expect(scopeKey({ filePath: 'src/a.css.ts' })).toBe('src/a.css.ts$$$');
});

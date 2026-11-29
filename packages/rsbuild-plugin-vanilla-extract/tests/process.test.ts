// processEvalResult + serializeVanillaModule on real vanilla-extract output
// (through tests/helpers/evaluate.ts, which calls the loader's own functions).
import { describe, expect, test } from '@rstest/core';
import { globalStyle, style } from '@vanilla-extract/css';

import { evaluate } from './helpers/evaluate';

// Shape of the reviewer's src2/comp.css.ts.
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

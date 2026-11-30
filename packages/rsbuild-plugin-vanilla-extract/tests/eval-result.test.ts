import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import type { Rspack } from '@rsbuild/core';
import { afterAll, beforeAll, describe, expect, rs, test } from '@rstest/core';

import { assertEvalResult, assetMarker, evaluateStyleFile, matchAssets, replaceAssets } from '../src/evaluate';
import type { EvalResult } from '../src/process';
import { createCollector } from '../src/runtime/collector.js';
import type { EnvironmentStore } from '../src/store';

describe('the result of an evaluation', () => {
  test('the exports of the entry the runtime rule compiled', () => {
    const result = { collector: createCollector(() => 'short').collector, registry: [], exportsNs: {} };
    expect(() => assertEvalResult(result, 'src/a.css.ts')).not.toThrow();
  });

  test.each([
    ['the placeholder entry (an empty namespace)', Object.create(null)],
    ['nothing', undefined],
    ['no registry', { collector: {}, exportsNs: {} }],
  ])('%s: a named error with the reason', (_label, result) => {
    expect(() => assertEvalResult(result, 'src/a.css.ts')).toThrow(
      expect.objectContaining({
        name: 'RuntimeRuleNotAppliedError',
        message: expect.stringContaining(
          "src/a.css.ts was evaluated without the plugin's runtime rule: runtime/entry.js was not compiled by it.",
        ),
      }),
    );
  });
});

describe('asset marker helpers', () => {
  test('replaceAssets and matchAssets are stateless across repeated calls', () => {
    const a = assetMarker('/proj/src/a.png');
    const b = assetMarker('/proj/src/b.png');
    const s1 = `url(${a}) url(${b})`;
    const s2 = `url(${b})`;

    expect(matchAssets(s1)).toEqual([
      { index: 4, length: a.length, abs: '/proj/src/a.png' },
      { index: 4 + a.length + 6, length: b.length, abs: '/proj/src/b.png' },
    ]);
    expect(matchAssets(s2)).toEqual([{ index: 4, length: b.length, abs: '/proj/src/b.png' }]);
    expect(matchAssets('plain')).toEqual([]);

    expect(replaceAssets(s1, (abs) => path.posix.basename(abs))).toBe('url(a.png) url(b.png)');
    expect(replaceAssets(s2, (abs) => path.posix.basename(abs))).toBe('url(b.png)');
    expect(replaceAssets('plain', () => 'unused')).toBe('plain');
  });
});

describe('evaluateStyleFile scope resource caching', () => {
  let root: string;
  let entryFile: string;
  let ownScopeFile: string;
  let store: EnvironmentStore;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 've-eval-resource-'));
    fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
    entryFile = path.join(root, 'src/entry.css.ts');
    ownScopeFile = path.join(root, 'src/ui/button.css.ts');
    fs.writeFileSync(entryFile, '');
    fs.writeFileSync(ownScopeFile, '');
    const req = createRequire(path.join(process.cwd(), 'package.json'));
    req('@vanilla-extract/css/transformCss');
    req('@vanilla-extract/css/adapter');
    store = {
      identifiers: 'short',
      root,
      packageName: 'app',
      require: req,
      requireExternal: createRequire(path.join(root, 'package.json')),
    };
  });

  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test('attaches resource per scope and checks fs.existsSync at most once per scope', async () => {
    const icon = path.join(root, 'src/ui/icon.png');
    const marker = assetMarker(icon);
    const result: EvalResult = {
      collector: {
        css: [
          {
            css: { type: 'local', selector: '.btn_a', rule: { backgroundImage: `url(${marker})` } },
            fileScope: { filePath: 'src/ui/button.css.ts', packageName: 'app' },
          },
          {
            css: {
              type: 'local',
              selector: '.btn_b',
              rule: { maskImage: `url(${marker})`, borderImage: `url(${marker})` },
            },
            fileScope: { filePath: 'src/ui/button.css.ts', packageName: 'app' },
          },
          {
            css: { type: 'local', selector: '.ext_c', rule: { backgroundImage: `url(${marker})` } },
            fileScope: { filePath: 'src/ext.css.ts', packageName: 'other-pkg' },
          },
          {
            css: { type: 'local', selector: '.gone_d', rule: { color: 'red' } },
            fileScope: { filePath: 'src/missing.css.ts', packageName: 'app' },
          },
        ],
        localClassNames: [],
        composed: [],
        used: [],
      },
      registry: [],
      exportsNs: {},
    };
    const ctx = {
      importModule: async () => result,
    } as unknown as Rspack.LoaderContext<unknown>;

    const existsSpy = rs.spyOn(fs, 'existsSync');
    try {
      const evaluated = await evaluateStyleFile(ctx, entryFile, store);
      expect(evaluated.scopes).toHaveLength(3);
      expect(evaluated.scopes[0]?.resource).toBe(ownScopeFile);
      expect(evaluated.scopes[0]?.css).toContain('url(./icon.png)');
      // Foreign package falls back to entryFile without fs.existsSync.
      expect(evaluated.scopes[1]?.resource).toBe(entryFile);
      expect(evaluated.scopes[1]?.css).toContain('url(./ui/icon.png)');
      // Missing project file falls back to entryFile.
      expect(evaluated.scopes[2]?.resource).toBe(entryFile);

      const ownChecks = existsSpy.mock.calls.filter(([p]) => p === ownScopeFile);
      const foreignChecks = existsSpy.mock.calls.filter(([p]) => String(p).endsWith('ext.css.ts'));
      const missingChecks = existsSpy.mock.calls.filter(([p]) => p === path.join(root, 'src/missing.css.ts'));
      expect(ownChecks).toHaveLength(1);
      expect(foreignChecks).toHaveLength(0);
      expect(missingChecks).toHaveLength(1);
    } finally {
      existsSpy.mockRestore();
    }
  });
});

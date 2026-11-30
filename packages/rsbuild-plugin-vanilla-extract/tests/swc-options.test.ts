// SWC options of the eval layer, from Rsbuild's: parser-relevant settings
// only, no plugins, no React Refresh, no browser targets or helper imports.
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';
import { afterAll, describe, expect, test } from '@rstest/core';

import { baseEvalSwcOptions, findSwcOptions, inheritSwcOptions } from '../src/swc-options';
import { build, makeFixture, removeFixtures, veLinks } from './helpers/build';

const RSBUILD = {
  detectSyntax: 'auto',
  isModule: 'unknown',
  env: { targets: ['chrome >= 107'] },
  jsc: {
    externalHelpers: true,
    parser: { decorators: true, syntax: 'typescript', tsx: true },
    experimental: { cacheRoot: '/x/.swc', keepImportAttributes: true, plugins: [['swc-plugin-x', {}]] },
    transform: {
      legacyDecorator: true,
      decoratorMetadata: true,
      useDefineForClassFields: false,
      optimizer: { globals: { vars: { X: '1' } } },
      react: { runtime: 'automatic', importSource: '@emotion/react', refresh: true, development: true },
    },
  },
};

describe('the eval layer’s SWC options', () => {
  test('inherits parser, decorator, class field, JSX runtime and import attribute settings', () => {
    const target = baseEvalSwcOptions();
    inheritSwcOptions(target, RSBUILD);
    expect(target).toEqual({
      detectSyntax: 'auto',
      isModule: 'unknown',
      jsc: {
        target: 'es2022',
        parser: { decorators: true, syntax: 'typescript', tsx: true },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
          useDefineForClassFields: false,
          react: { runtime: 'automatic', importSource: '@emotion/react', refresh: false, development: false },
        },
        experimental: { keepImportAttributes: true },
      },
    });
  });

  test('nothing to inherit: the base options', () => {
    const target = baseEvalSwcOptions();
    inheritSwcOptions(target, undefined);
    expect(target).toEqual(baseEvalSwcOptions());
  });

  test('Rsbuild’s rule is the first swc-loader that is not one of the plugin’s', () => {
    const own = { use: [{ loader: 'builtin:swc-loader', options: { own: true } }] };
    const rules = [
      own,
      { test: /\.css$/, use: [{ loader: 'css-loader' }] },
      { oneOf: [{ use: [{ loader: 'builtin:swc-loader', options: RSBUILD }] }] },
      { loader: 'builtin:swc-loader', options: { later: true } },
    ];
    expect(findSwcOptions(rules, (r) => r === own)).toBe(RSBUILD);
    expect(findSwcOptions([], () => false)).toBe(undefined);
  });
});

describe('eval SWC options in real Rsbuild builds', () => {
  afterAll(removeFixtures);

  const shallowCopyUses = (rules: Rspack.RuleSetRules | undefined): void => {
    if (!Array.isArray(rules)) return;
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') continue;
      const r = rule as { use?: unknown; oneOf?: Rspack.RuleSetRules; rules?: Rspack.RuleSetRules };
      if (Array.isArray(r.use)) {
        r.use = r.use.map((u) =>
          u && typeof u === 'object' && 'options' in u && u.options && typeof u.options === 'object'
            ? { ...u, options: { ...(u.options as Record<string, unknown>) } }
            : u,
        );
      }
      shallowCopyUses(r.oneOf);
      shallowCopyUses(r.rules);
    }
  };

  test('shallow-copied loader options still inherit decorators and update persistent cache.version', async () => {
    const files = {
      'src/tokens.ts': `function key(target: any, name: any) {
  if (target?.constructor) target.constructor.keys = [...(target.constructor.keys ?? []), name];
}
export class Tokens {
  static keys?: string[];
  @key brand = 'x';
}
`,
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import { Tokens } from './tokens';
new Tokens();
export const a = style({ color: Tokens.keys?.join('') === 'brand' ? 'rgb(1, 2, 3)' : 'red' });
`,
      'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    };

    const runWithDecorators = async (version: 'legacy' | '2022-03', name: string) => {
      const dir = makeFixture(name, files, veLinks());
      let seenCacheVersion: string | undefined;
      const probe: RsbuildPlugin = {
        name: 'test:probe-cache-version',
        setup(api) {
          api.onBeforeCreateCompiler({
            order: 'post',
            handler: ({ bundlerConfigs }) => {
              const cache = bundlerConfigs[0]?.cache;
              if (typeof cache === 'object' && cache !== null && 'version' in cache) {
                seenCacheVersion = (cache as { version?: string }).version;
              }
            },
          });
        },
      };
      const out = await build(
        dir,
        {
          mode: 'production',
          source: { decorators: { version } },
          performance: { buildCache: true },
          tools: {
            rspack(config) {
              shallowCopyUses(config.module?.rules);
            },
          },
        },
        undefined,
        [probe],
      );
      return { out, seenCacheVersion };
    };

    const legacy = await runWithDecorators('legacy', 'swc-shallow-copy-legacy');
    expect(legacy.out.css()).toMatch(/color: #010203/);
    expect(legacy.seenCacheVersion).toMatch(/-ve-swc-[a-z0-9]+$/i);

    // 2022-03 decorators evaluate differently and must yield a different cache.version hash.
    const modern = await runWithDecorators('2022-03', 'swc-shallow-copy-2022');
    expect(modern.out.css()).toMatch(/color: red/);
    expect(modern.seenCacheVersion).toMatch(/-ve-swc-[a-z0-9]+$/i);
    expect(modern.seenCacheVersion).not.toBe(legacy.seenCacheVersion);
  });
});

// SWC options of the eval layer, from Rsbuild's (PR review 1.2): parser-relevant settings
// only, no plugins, no React Refresh, no browser targets or helper imports.
import { describe, expect, test } from '@rstest/core';

import { baseEvalSwcOptions, findSwcOptions, inheritSwcOptions } from '../src/swc-options';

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
    expect(findSwcOptions(rules, new WeakSet([own]))).toBe(RSBUILD);
    expect(findSwcOptions([], new WeakSet())).toBe(undefined);
  });
});

import { describe, expect, test } from '@rstest/core';

import { isOwnRule, markOwnRule } from '../src/own-rules';

describe('own rules', () => {
  test('a marked rule and the copies other plugins make of it are own rules', () => {
    const rule = markOwnRule({ test: /\.css\.ts$/, use: [{ loader: 'x' }] });
    expect(isOwnRule(rule)).toBe(true);
    // Rsdoctor: `{ ...rule, use }`, and `const { loaders, ...rest } = rule`.
    expect(isOwnRule({ ...rule, use: [] })).toBe(true);
    const { use: _use, ...rest } = rule;
    expect(isOwnRule(rest)).toBe(true);
    expect(isOwnRule(Object.assign({}, rule))).toBe(true);
  });

  test('other rules are not', () => {
    expect(isOwnRule({ test: /\.css\.ts$/ })).toBe(false);
    expect(isOwnRule(undefined)).toBe(false);
    expect(isOwnRule('loader')).toBe(false);
  });

  test('the marker is invisible to what reads the rule as data', () => {
    const rule = markOwnRule({ test: 'a' });
    expect(Object.keys(rule)).toEqual(['test']);
    expect(JSON.stringify(rule)).toBe('{"test":"a"}');
  });
});

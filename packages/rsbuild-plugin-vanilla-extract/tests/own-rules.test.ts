import { describe, expect, test } from '@rstest/core';

import { isEvalSwc, isOwnRule, markEvalSwc, markOwnRule } from '../src/own-rules';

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

describe('eval swc options marker', () => {
  test('a marked options object and its shallow copies stay marked', () => {
    const opts = markEvalSwc({ detectSyntax: 'auto', jsc: { target: 'es2022' } });
    expect(isEvalSwc(opts)).toBe(true);
    expect(isEvalSwc({ ...opts })).toBe(true);
    expect(isEvalSwc(Object.assign({}, opts))).toBe(true);
    const { detectSyntax: _d, ...rest } = opts;
    expect(isEvalSwc(rest)).toBe(true);
  });

  test('unmarked objects and non-objects are not marked', () => {
    expect(isEvalSwc({ detectSyntax: 'auto' })).toBe(false);
    expect(isEvalSwc(undefined)).toBe(false);
    expect(isEvalSwc(null)).toBe(false);
    expect(isEvalSwc('swc')).toBe(false);
  });

  test('the marker is invisible to Object.keys and JSON.stringify', () => {
    const opts = markEvalSwc({ detectSyntax: 'auto' });
    expect(Object.keys(opts)).toEqual(['detectSyntax']);
    expect(JSON.stringify(opts)).toBe('{"detectSyntax":"auto"}');
  });
});

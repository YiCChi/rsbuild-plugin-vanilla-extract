import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from '@rstest/core';
import { PLUGIN_NAME as CONSTANT_NAME, ENTRY, REGISTRY, RUNTIME_DIR } from '../src/constants';
import vanillaCssLoader from '../src/css-loader';
import { PLUGIN_NAME, pluginVanillaExtract } from '../src/index';
import { serializeCss } from '../src/loader';

const load = (query: string) => (vanillaCssLoader as (this: { query: string }) => string).call({ query });

describe('CSS serialization round trip', () => {
  test('short CSS is base64url', () => {
    const css = '.a { color: red; }';
    const s = serializeCss(css);
    expect(s.startsWith('#')).toBe(false);
    expect(s).toMatch(/^[\w-]+$/);
    expect(load(`?source=${s}`)).toBe(css);
  });

  test('CSS above 1000 chars is gzipped and flagged with #', () => {
    const css = Array.from({ length: 200 }, (_, i) => `.c${i} { margin: ${i}px; }`).join('\n');
    expect(css.length).toBeGreaterThan(1000);
    const s = serializeCss(css);
    expect(s.startsWith('#')).toBe(true);
    expect(s.length).toBeLessThan(css.length);
    // `#` must survive as part of the loader query.
    expect(load(`?source=${s}`)).toBe(css);
  });

  test('non-ASCII content', () => {
    const css = '.a::before { content: "→ ✓ é ß 🎨"; }';
    expect(load(`?source=${serializeCss(css)}`)).toBe(css);
  });

  test('missing source yields empty CSS', () => {
    expect(load('')).toBe('');
  });
});

describe('package surface', () => {
  test('plugin name', () => {
    expect(PLUGIN_NAME).toBe('rsbuild:vanilla-extract');
    expect(CONSTANT_NAME).toBe(PLUGIN_NAME);
    expect(pluginVanillaExtract().name).toBe(PLUGIN_NAME);
  });

  test('runtime files are resolved next to the module', () => {
    expect(path.dirname(ENTRY)).toBe(RUNTIME_DIR);
    expect(path.dirname(REGISTRY)).toBe(RUNTIME_DIR);
    expect(fs.existsSync(ENTRY)).toBe(true);
    expect(fs.existsSync(REGISTRY)).toBe(true);
  });
});

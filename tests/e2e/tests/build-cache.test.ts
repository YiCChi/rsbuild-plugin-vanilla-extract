// Persistent cache (performance.buildCache) across separate rsbuild processes.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import { build, CONFIG, cleanup, css, js, makeFixture } from './helpers/fixture';

afterAll(cleanup);

describe('build-cache', () => {
  const dir = makeFixture('build-cache', APP, {
    config: CONFIG(`{ performance: { buildCache: true }, ve: { identifiers: process.env.VE_IDENT } }`),
  });
  const short = { VE_IDENT: 'short' };

  test('cold build', async () => {
    const r = await build(dir, [], short);
    expect(r.ok, r.log).toBe(true);
    expect(fs.existsSync(path.join(dir, 'node_modules/.cache'))).toBe(true);
  });

  test('warm build', async () => {
    const r = await build(dir, [], short);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(/margin: 3px/);
  });

  test('tracked dependency edit invalidates', async () => {
    fs.writeFileSync(path.join(dir, 'src/tokens.ts'), `export const gap = '11px';\n`);
    const r = await build(dir, [], short);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(/margin: 11px/);
  });

  test('plugin option change invalidates (cacheDigest)', async () => {
    const r = await build(dir, [], { VE_IDENT: 'debug' });
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(/button_base__/);
  });
});

// The eval layer's SWC options inherit Rsbuild's (decorators, parser settings) on the final
// config, which Rspack does not hash into the style module's cache (review of PR #2, 2.3):
// switching `source.decorators` through an environment variable, same config file, must
// not reuse what the other semantics evaluated.
describe('build-cache: inherited SWC options', () => {
  const dir = makeFixture(
    'build-cache-swc',
    {
      'src/tokens.ts': `export const seen: string[] = [];
function key(target: unknown, _name: unknown) {
  seen.push(target === undefined ? 'standard' : 'legacy');
}
export class Tokens {
  @key brand = 'x';
}
`,
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import { seen } from './tokens';
export const a = style({ color: seen[0] === 'legacy' ? 'rgb(1, 2, 3)' : 'rgb(4, 5, 6)' });
`,
      'src/index.ts': `import { a } from './a.css';\ndocument.body.className = a;\n`,
    },
    {
      config: CONFIG(
        `{ performance: { buildCache: true }, source: { decorators: { version: process.env.VE_DECORATORS } } }`,
      ),
    },
  );

  test.each([
    ['legacy', /color: (?:#010203|rgb\(1, 2, 3\))/],
    ['2022-03', /color: (?:#040506|rgb\(4, 5, 6\))/],
    ['legacy', /color: (?:#010203|rgb\(1, 2, 3\))/],
  ])('decorators %s', async (version, color) => {
    const r = await build(dir, [], { VE_DECORATORS: version });
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(color);
  });
});

// The virtual CSS request names the CSS by hash and the CSS lives in memory (design §7.2).
// Across processes, either side may come from the persistent cache while the other one
// rebuilds. A pass-through loader on the virtual CSS with its own file dependency lets
// the test invalidate the CSS modules alone.
describe('build-cache: style module and virtual CSS module rebuilt separately', () => {
  const dir = makeFixture(
    'build-cache-split',
    {
      ...APP,
      'css-dep.txt': '1',
      'css-dep-loader.cjs': `const path = require('node:path');
module.exports = function (source) {
  this.addDependency(path.resolve(__dirname, 'css-dep.txt'));
  return source;
};`,
    },
    {
      config: CONFIG(
        `{ performance: { buildCache: true }, tools: { rspack: { module: { rules: [{ test: /\\.vanilla\\.css$/, use: [{ loader: path.resolve('css-dep-loader.cjs') }] }] } } } }`,
        `import path from 'node:path';`,
      ),
    },
  );
  const expectFullCss = (c: string, margin = '3px') => {
    expect(c).toMatch(/--[a-z0-9_]+: hotpink/);
    expect(c).toContain(`margin: ${margin}`);
    expect(c).toContain('font-size: 20px');
    expect(c).toMatch(/> span \{\n {2}font-weight: 700/);
  };

  test('cold build', async () => {
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expectFullCss(css(dir));
  });

  test('virtual CSS rebuilds while the style modules come from the cache', async () => {
    fs.writeFileSync(path.join(dir, 'css-dep.txt'), '2');
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expectFullCss(css(dir));
  });

  test('style modules rebuild while the virtual CSS comes from the cache', async () => {
    fs.appendFileSync(path.join(dir, 'src/tokens.ts'), '// same value\n');
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expectFullCss(css(dir));
  });

  test('a CSS change after both were cached', async () => {
    fs.writeFileSync(path.join(dir, 'src/tokens.ts'), `export const gap = '13px';\n`);
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expectFullCss(css(dir), '13px');
  });
});

// A style module whose import failed to build emits a placeholder that is never cached.
describe('build-cache: recovering from a broken dependency', () => {
  const dir = makeFixture('build-cache-broken', APP, { config: CONFIG(`{ performance: { buildCache: true } }`) });

  test('broken, then fixed, across processes', async () => {
    expect((await build(dir)).ok).toBe(true);
    fs.writeFileSync(path.join(dir, 'src/tokens.ts'), `export const = ;\nexport const gap = '5px';\n`);
    expect((await build(dir)).ok).toBe(false);
    fs.writeFileSync(path.join(dir, 'src/tokens.ts'), `export const gap = '5px';\n`);
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toContain('margin: 5px');
    expect(js(dir)).not.toContain('was not evaluated');
  });
});

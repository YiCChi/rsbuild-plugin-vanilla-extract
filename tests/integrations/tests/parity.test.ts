// Setups where this plugin must give what @vanilla-extract/webpack-plugin gives on Rsbuild
// (found in the M3b review): a package that only loads through Node (`externals`), a
// project root without a named package.json (the package name file scopes carry), and
// values exported through `export { local as exported }` lists (development names).
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, describe, expect, test } from '@rstest/core';

import { BIN, cleanup, makeFixture, readAll, run } from './helpers/fixture';

afterAll(cleanup);

const PACKAGES = [
  '@rsbuild/core',
  '@vanilla-extract/css',
  '@vanilla-extract/webpack-plugin',
  'webpack',
  'rsbuild-plugin-vanilla-extract',
];

type Files = Record<string, string>;
type Mode = 'production' | 'development';

const official = (options = '') => `import { defineConfig } from '@rsbuild/core';
import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';

export default defineConfig({ tools: { rspack: { plugins: [new VanillaExtractPlugin(${options})] } } });
`;
const ours = (options = '') => `import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({ plugins: [pluginVanillaExtract(${options})] });
`;

/**
 * Build `files` (relative to the project root, written over a copy of the getting-started
 * fixture) with `config`; `outer` is written to the directory above the root, and the
 * root's own package.json is replaced by `rootPackageJson` (undefined: removed).
 */
async function build(
  files: Files,
  config: string,
  mode: Mode,
  layout: { outer?: string; rootPackageJson?: string | null } = {},
): Promise<string> {
  const dir = makeFixture('getting-started', { packages: PACKAGES });
  for (const [rel, content] of Object.entries({ 'rsbuild.config.ts': config, ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  if (layout.outer !== undefined) fs.writeFileSync(path.join(dir, '../package.json'), layout.outer);
  if (layout.rootPackageJson === null) fs.rmSync(path.join(dir, 'package.json'));
  else if (layout.rootPackageJson !== undefined)
    fs.writeFileSync(path.join(dir, 'package.json'), layout.rootPackageJson);
  const r = await run(BIN.rsbuild(), ['build', ...(mode === 'development' ? ['--mode', 'development'] : [])], dir);
  if (!r.ok) throw new Error(`build failed in ${dir}:\n${r.log}`);
  return readAll(path.join(dir, 'dist'), '.css');
}

/** CSS rules, sorted. */
const rules = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((r) => r.trim())
    .filter(Boolean)
    .sort();

describe('externals: a package that reads a file next to its own code', () => {
  const files: Files = {
    'node_modules/tokens-pkg/package.json': JSON.stringify({ name: 'tokens-pkg', version: '1.0.0', main: 'index.js' }),
    'node_modules/tokens-pkg/tokens.json': JSON.stringify({ brand: 'rgb(12, 34, 56)' }),
    'node_modules/tokens-pkg/index.js':
      "const fs = require('fs');\nconst path = require('path');\nmodule.exports = JSON.parse(fs.readFileSync(path.join(__dirname, 'tokens.json'), 'utf8'));\n",
    'src/button.css.ts': `import { style } from '@vanilla-extract/css';
import tokens from 'tokens-pkg';
export const button = style({ color: tokens.brand });
`,
  };

  test("`externals: ['tokens-pkg']` in both plugins: the same CSS", async () => {
    const [a, b] = await Promise.all([
      build(files, official("{ externals: ['tokens-pkg'] }"), 'production'),
      build(files, ours("{ externals: ['tokens-pkg'] }"), 'production'),
    ]);
    expect(a).toContain('#0c2238');
    expect(rules(b)).toEqual(rules(a));
  });
});

describe('the package name file scopes carry: the closest named package.json at or above the root', () => {
  const outer = JSON.stringify({ name: 'outer-workspace-pkg', private: true });
  test.each([
    ['no package.json at the root', null],
    ['a package.json without a name at the root', '{ "private": true }'],
  ] as const)('%s: the same production class names', async (_, rootPackageJson) => {
    const layout = { outer, rootPackageJson };
    const [a, b] = await Promise.all([
      build({}, official(), 'production', layout),
      build({}, ours(), 'production', layout),
    ]);
    expect(a).toMatch(/\._?[0-9a-z]+\{/);
    expect(rules(b)).toEqual(rules(a));
  });
});

describe('export lists: development names come from the local variable', () => {
  const files: Files = {
    'src/button.css.ts': `import { style } from '@vanilla-extract/css';
const root = style({ color: 'red' });
export { root as alias };
const a = style({ color: 'blue' });
const c = style({ color: 'green' });
export { a as b, c };
const d = style({ color: 'navy' });
export { d as default };
`,
    'src/index.ts': `import d, * as all from './button.css';\nconsole.log(d, all);\n`,
  };

  test('`export { a as b }`, `export { a as b, c }`, `export { a as default }`: the same names', async () => {
    const [a, b] = await Promise.all([build(files, official(), 'development'), build(files, ours(), 'development')]);
    const names = (css: string) => (css.match(/\.button_\w+__[0-9a-z]+/g) ?? []).sort();
    expect(names(a)).toEqual([
      expect.stringMatching(/^\.button_a__/),
      expect.stringMatching(/^\.button_c__/),
      expect.stringMatching(/^\.button_d__/),
      expect.stringMatching(/^\.button_root__/),
    ]);
    expect(names(b)).toEqual(names(a));
  });
});

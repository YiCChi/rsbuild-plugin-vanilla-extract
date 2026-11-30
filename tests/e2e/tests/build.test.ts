// Production / development builds through the rsbuild CLI. One describe per scenario
// of the first prototype (`git show f718207:docs/spike/verify.mjs`); test names keep its check names.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import {
  type BuildResult,
  build,
  CONFIG,
  cleanup,
  count,
  css,
  js,
  link,
  makeFixture,
  PLUGIN_DIR,
} from './helpers/fixture';

afterAll(cleanup);

const SSR_ENVIRONMENTS = `{ environments: {
  web: { source: { entry: { index: './src/index.ts' } } },
  node: { source: { entry: { server: './src/server.ts' } }, output: { target: 'node', distPath: { root: 'dist/server' } } },
} }`;

describe('basic-prod', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture('basic-prod', APP);
    r = await build(dir);
  });

  test('build passes', () => {
    expect(r.ok, r.log).toBe(true);
  });

  test('short ids, vars resolved', () => {
    const c = css(dir);
    expect(c).toMatch(/\.[a-z0-9_]+ \{\n {2}--[a-z0-9_]+: hotpink/);
    expect(c).toContain('margin: 3px');
  });

  test('recipe serialized via createRuntimeFn', () => {
    expect(js(dir)).toContain('createRuntimeFn');
  });

  test('theme rule emitted once (dedupe across importers)', () => {
    expect(count(css(dir), 'hotpink')).toBe(1);
  });

  test('plugin imports no @vanilla-extract/integration / babel / esbuild', () => {
    const dist = path.join(PLUGIN_DIR, 'dist');
    const code = fs
      .readdirSync(dist, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.m?js$/.test(e.name))
      .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'utf8'))
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    // Imports, not names: the plugin names `esbuildOptions` of the official plugins in its
    // option check.
    expect(code).not.toMatch(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](?:@vanilla-extract\/integration|@babel\/|esbuild)/,
    );
    expect(code).toMatch(/\bfrom\s*["']@emotion\/hash["']/);
    const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@emotion/hash']);
  });
});

describe('side-effects-false', () => {
  let dir: string;
  const results: BuildResult[] = [];
  beforeAll(async () => {
    dir = makeFixture(
      'side-effects-false',
      {
        ...APP,
        'src/global.css.ts': `import { globalStyle } from '@vanilla-extract/css';\nglobalStyle('body', { margin: 0 });\n`,
        'src/index.ts': `import './global.css';\n${APP['src/index.ts']}`,
      },
      { pkg: { sideEffects: false } },
    );
    for (let i = 0; i < 5; i++) results.push(await build(dir));
  });

  test('5/5 prod builds pass (no Rspack panic)', () => {
    const failed = results.filter((r) => !r.ok);
    expect(failed.length, failed[0]?.log).toBe(0);
  });

  test('side-effect-only globalStyle file kept', () => {
    expect(css(dir)).toMatch(/body \{\n {2}margin: 0/);
  });
});

// Rules added by other plugins (config time or from apply(), like ReactRefreshRspackPlugin)
// must never run on modules evaluated in the eval layer.
describe('layer-fence', () => {
  test('config-time and apply()-time foreign rules stay out of the eval layer', async () => {
    const dir = makeFixture(
      'layer-fence',
      {
        ...APP,
        'tripwire-loader.cjs': `module.exports = function (s) {
  if (this._module && this._module.layer) throw new Error('TRIPWIRE(' + this.getOptions().from + '): foreign rule ran in layer for ' + this.resourcePath);
  return s;
};`,
      },
      {
        config: CONFIG(
          `{ plugins: [pluginReact()], tools: { rspack: {
          module: { rules: [{ test: /\\.[jt]sx?$/, use: [{ loader: tripwire, options: { from: 'config' } }] }] },
          plugins: [{ apply(compiler) { compiler.options.module.rules.unshift({ test: /\\.[jt]sx?$/, use: [{ loader: tripwire, options: { from: 'apply' } }] }); } }],
        } } }`,
          `import { pluginReact } from '@rsbuild/plugin-react';\nimport path from 'node:path';\nconst tripwire = path.resolve('tripwire-loader.cjs');`,
        ),
      },
    );
    const r = await build(dir, ['--mode', 'development']);
    expect(r.ok, r.log).toBe(true);
    expect(r.log).not.toMatch(/TRIPWIRE/);
  });
});

describe('alias', () => {
  test('source alias + tsconfig paths resolve inside the eval layer', async () => {
    const dir = makeFixture(
      'alias',
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '~/*': ['./lib/*'] } } }),
        'lib/tokens2.ts': `export const radius = '5px';\n`,
        'src/tokens.ts': `export const gap = '9px';\n`,
        'src/box.css.ts': `import { style } from '@vanilla-extract/css';\nimport { gap } from '@/tokens';\nimport { radius } from '~/tokens2';\nexport const box = style({ margin: gap, borderRadius: radius });\n`,
        'src/index.ts': `import { box } from './box.css';\nconsole.log(box);\n`,
      },
      { config: CONFIG(`{ resolve: { alias: { '@': './src' } } }`) },
    );
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(/margin: 9px/);
    expect(css(dir)).toMatch(/border-radius: 5px/);
  });
});

describe('vendors-cachegroup', () => {
  test('VE CSS stays out of vendors.css', async () => {
    const dir = makeFixture('vendors-cachegroup', APP, {
      config: CONFIG(
        `{ tools: { rspack: { optimization: { splitChunks: { chunks: 'all', cacheGroups: { vendors: { test: /[\\\\/]node_modules[\\\\/]/, name: 'vendors', enforce: true } } } } } } }`,
      ),
    });
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    const cssDir = path.join(dir, 'dist/static/css');
    const files = fs.existsSync(cssDir) ? fs.readdirSync(cssDir) : [];
    const vendorCss = files
      .filter((f) => f.startsWith('vendors'))
      .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
      .join('');
    // The vendors chunk exists (the recipes runtime lives in node_modules) ...
    expect(fs.readdirSync(path.join(dir, 'dist/static/js')).some((f) => f.startsWith('vendors'))).toBe(true);
    // ... and holds none of the VE CSS.
    expect(vendorCss).not.toMatch(/hotpink/);
    expect(css(dir)).toMatch(/hotpink/);
  });
});

describe('assets', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture('assets', {
      'assets/big.png': Buffer.alloc(9000, 7),
      'assets/small.png': Buffer.from('89504e470d0a1a0a', 'hex'),
      'src/styles/hero.css.ts': `import { style } from '@vanilla-extract/css';
import big from '../../assets/big.png';
import small from '../../assets/small.png';
export const hero = style({ backgroundImage: \`url(\${big}), url(\${small})\` });
export const bigUrl = big;
export const label = \`img:\${big}\`;
`,
      'src/index.ts': `import { hero, bigUrl, label } from './styles/hero.css';\nconsole.log(hero, bigUrl, label);\n`,
    });
    r = await build(dir);
  });

  test('asset above inline limit builds', () => {
    expect(r.ok, r.log).toBe(true);
  });

  test('CSS url() points at emitted asset', () => {
    expect(css(dir)).toMatch(/url\([^)]*static\/image\/big\.[0-9a-f]+\.png/);
  });

  test('small asset inlined as data URI', () => {
    expect(css(dir)).toMatch(/url\("?data:image\/png;base64/);
  });

  test('JS export resolves to emitted asset URL', () => {
    expect(js(dir)).toMatch(/static\/image\/big\.[0-9a-f]+\.png/);
    expect(js(dir) + css(dir)).not.toMatch(/__ve_asset_/);
  });
});

describe('tla', () => {
  test('top-level await fails with a clear message', async () => {
    const dir = makeFixture('tla', {
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nawait Promise.resolve();\nexport const a = style({ color: 'red' });\n`,
      'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    });
    const r = await build(dir);
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/Top-level await is not supported/);
  });
});

describe('circular', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture('circular', {
      'src/styles/theme.css.ts': APP['src/theme.css.ts'] as string,
      'src/styles/a.css.ts': `import { style } from '@vanilla-extract/css';\nimport { vars } from './index';\nexport const a = style({ color: vars.color.brand, zIndex: 3 });\n`,
      'src/styles/index.ts': `export * from './theme.css';\nexport * from './a.css';\n`,
      'src/index.ts': `import { a, themeClass } from './styles';\nconsole.log(a, themeClass);\n`,
    });
    r = await build(dir);
  });

  test('cycle through a barrel builds', () => {
    expect(r.ok, r.log).toBe(true);
  });

  test('no duplicated rules', () => {
    expect(count(css(dir), 'z-index: 3')).toBe(1);
    expect(count(css(dir), 'hotpink')).toBe(1);
  });
});

describe('ssr-environments', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture(
      'ssr-environments',
      { ...APP, 'src/server.ts': `import { base } from './button.css';\nexport const cls = base;\n` },
      { config: CONFIG(SSR_ENVIRONMENTS) },
    );
    r = await build(dir);
  });

  test('web + node build', () => {
    expect(r.ok, r.log).toBe(true);
  });

  test('node bundle uses the same class name as web CSS', () => {
    const id = /\.([a-z0-9_]+) \{\n {2}padding/.exec(css(dir))?.[1];
    expect(id).toBeTruthy();
    expect(js(dir, 'dist/server')).toContain(id);
  });

  test('node environment emits no CSS', () => {
    expect(css(dir, 'dist/server')).toBe('');
    expect(js(dir, 'dist/server')).not.toMatch(/vanilla\.css/);
  });
});

// A composition without own rules that is used in a selector keeps its class in the export,
// in web and node builds alike.
describe('selector-composition', () => {
  let dir: string;
  let prod: BuildResult;
  let prodCss = '';
  let prodWebJs = '';
  let prodNodeJs = '';
  beforeAll(async () => {
    dir = makeFixture(
      'selector-composition',
      {
        'src/comp.css.ts': `import { style, globalStyle } from '@vanilla-extract/css';
const a = style({ color: 'red' });
export const usedInSelector = style([a]);
globalStyle(\`\${usedInSelector} span\`, { color: 'green' });
export const neverUsed = style([a]);
`,
        'src/index.ts': `import * as c from './comp.css';\nconsole.log(c);\n`,
        'src/server.ts': `import { usedInSelector } from './comp.css';\nexport const cls = usedInSelector;\n`,
      },
      { config: CONFIG(SSR_ENVIRONMENTS) },
    );
    prod = await build(dir);
    prodCss = css(dir);
    prodWebJs = js(dir, 'dist/static');
    prodNodeJs = js(dir, 'dist/server');
  });

  const used = () => /\.([\w-]+) span \{/.exec(prodCss)?.[1] as string;

  test('build passes', () => {
    expect(prod.ok, prod.log).toBe(true);
  });

  test('web JS keeps the class the selector uses', () => {
    expect(used()).toBeTruthy();
    expect(prodWebJs).toContain(used());
  });

  test('node JS keeps it too', () => {
    expect(used()).toBeTruthy();
    expect(prodNodeJs).toContain(used());
  });

  test('dev: used composition kept, unused one stripped', async () => {
    const d = await build(dir, ['--mode', 'development']);
    expect(d.ok, d.log).toBe(true);
    expect(js(dir, 'dist/static')).toMatch(/comp_usedInSelector__/);
    expect(js(dir, 'dist/static')).not.toMatch(/comp_neverUsed__/);
  });
});

// A workspace package (outside node_modules) whose style files use recipes and a
// @vanilla-extract/* package the app itself cannot resolve.
describe('workspace-package', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture('workspace-package', {
      'packages/ui/package.json': JSON.stringify({
        name: '@acme/ui',
        private: true,
        type: 'module',
        exports: { '.': './src/index.ts' },
      }),
      'packages/ui/node_modules/@vanilla-extract/private-tokens/package.json': JSON.stringify({
        name: '@vanilla-extract/private-tokens',
        type: 'module',
        exports: './index.js',
      }),
      'packages/ui/node_modules/@vanilla-extract/private-tokens/index.js': `export const pad = 4;\n`,
      'packages/ui/src/button.css.ts': `import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { pad } from '@vanilla-extract/private-tokens';
export const root = style({ color: 'rebeccapurple' });
export const button = recipe({ base: { padding: pad }, variants: { size: { sm: { fontSize: 13 } } } });
`,
      'packages/ui/src/index.ts': `export { root, button } from './button.css';\n`,
      'src/index.ts': `import { root, button } from '@acme/ui';\nconsole.log(root, button({ size: 'sm' }));\n`,
    });
    link(path.join(dir, 'node_modules/@acme/ui'), path.join(dir, 'packages/ui'));
    r = await build(dir);
  });

  test('build passes', () => {
    expect(r.ok, r.log).toBe(true);
  });

  test('package CSS present (recipes + package-local dependency)', () => {
    const c = css(dir);
    expect(c).toMatch(/#639/);
    expect(c).toMatch(/padding: 4px/);
    expect(c).toMatch(/font-size: 13px/);
  });

  test('recipe runtime serialized', () => {
    expect(js(dir)).toContain('createRuntimeFn');
  });
});

// An ES module that mentions require( in a comment is still treated as ESM.
describe('mixed-syntax', () => {
  test('debug names survive (ESM footer)', async () => {
    const dir = makeFixture('mixed-syntax', {
      'src/mixed.css.ts': `import { style } from '@vanilla-extract/css';
// Note: do not use require() in this file. exports.foo is not a thing here.
export const box = style({ color: 'red' });
`,
      'src/index.ts': `import { box } from './mixed.css';\nconsole.log(box);\n`,
    });
    const r = await build(dir, ['--mode', 'development']);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toMatch(/\.mixed_box__\w+ \{/);
    expect(js(dir)).toMatch(/mixed_box__/);
  });
});

// One report per failure where possible: a module of the eval layer that fails to build is
// reported by Rspack (for the module in the main graph and for its eval-layer copy); the
// style files importing it do not add their own copy.
describe('error reporting', () => {
  // Rsbuild prints `File: ` with the OS separator when the error names an absolute path.
  const syntaxError = (s: string) => s.replace(/export const (\w+) =/, 'export const = ;\nexport const $1 =');
  const files = (rel: string, fn: (s: string) => string) => ({ ...APP, [rel]: fn(APP[rel] as string) });

  test('syntax error in a style file that others import', async () => {
    const dir = makeFixture('err-style', files('src/theme.css.ts', syntaxError));
    const r = await build(dir);
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/File: \.[\\/]src[\\/]theme\.css\.ts:/);
    expect(r.log).not.toMatch(/File: \.[\\/]src[\\/]button\.css\.ts/);
    // The module itself and its eval-layer copy (`|vanilla-extract`).
    expect(count(r.log, 'Syntax Error')).toBe(2);
  });

  test('syntax error in a plain module only style files import', async () => {
    const dir = makeFixture(
      'err-dep',
      files('src/tokens.ts', (s) => s.replace('export const gap', 'export const = ;\nexport const gap')),
    );
    const r = await build(dir);
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/src[\\/]tokens\.ts\|vanilla-extract/);
    expect(r.log).not.toMatch(/File: \.[\\/]src[\\/]button\.css\.ts/);
    expect(count(r.log, 'Syntax Error')).toBe(1);
  });

  test('an exception thrown while a style file runs is reported with its message', async () => {
    const dir = makeFixture(
      'err-throw',
      files('src/theme.css.ts', (s) => `${s}throw new Error('boom in theme');\n`),
    );
    const r = await build(dir);
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/boom in theme/);
  });
});

// Pure CommonJS config loading the ESM-only plugin via Node's native require(esm).
describe('cjs-config', () => {
  test('rsbuild.config.cjs builds the app with require(esm)', async () => {
    const dir = makeFixture(
      'cjs-config',
      {
        ...APP,
        'rsbuild.config.cjs': `const { defineConfig } = require('@rsbuild/core');
const { pluginVanillaExtract } = require('rsbuild-plugin-vanilla-extract');
module.exports = defineConfig({
  output: { minify: false },
  plugins: [pluginVanillaExtract()],
});
`,
      },
      { pkg: { type: 'commonjs' } },
    );
    fs.rmSync(path.join(dir, 'rsbuild.config.mjs'));
    const r = await build(dir);
    expect(r.ok, r.log).toBe(true);
    expect(css(dir)).toContain('hotpink');
    expect(css(dir)).toContain('margin: 3px');
    expect(js(dir)).toContain('createRuntimeFn');
  });
});

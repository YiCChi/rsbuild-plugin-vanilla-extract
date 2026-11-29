// A library built by the official @vanilla-extract/rollup-plugin with `preserveModules`
// (fixtures/rollup-lib), consumed by apps that run a vanilla-extract integration. Its
// `dist/button.css.js` is compiled output: plain exports, an import of
// `./button.css.js.vanilla.css` (a real CSS file next to it), no file scope. Its name
// matches every integration's style-file filter (PR review 6.2.1).
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { BIN, cleanup, installed, list, makeFixture, type RunResult, readAll, run } from './helpers/fixture';

afterAll(cleanup);

/** Top-level selectors of a stylesheet (unminified or not), whitespace collapsed. */
const selectors = (css: string): string[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|})\s*([^{}@][^{}]*?)\s*\{/g)].map((m) =>
    (m[1] as string).replace(/\s+/g, ' '),
  );

describe('a library built by @vanilla-extract/rollup-plugin (preserveModules)', () => {
  let lib: string;
  let libBuild: RunResult;
  let consumer: string;
  let builds: Record<'rsbuild' | 'vite' | 'webpack', RunResult>;

  beforeAll(async () => {
    lib = makeFixture('rollup-lib', {
      packages: ['@vanilla-extract/css', '@vanilla-extract/recipes', '@vanilla-extract/rollup-plugin', 'rollup'],
    });
    libBuild = await run(path.join(installed('rollup'), 'dist/bin/rollup'), ['-c'], lib);
    if (!libBuild.ok) return;
    consumer = makeFixture('rslib-bundleless-ve-consumer', {
      packages: [
        '@rsbuild/core',
        'rsbuild-plugin-vanilla-extract',
        '@vanilla-extract/css',
        '@vanilla-extract/vite-plugin',
        '@vanilla-extract/webpack-plugin',
        'vite',
        'webpack',
        'css-loader',
        'mini-css-extract-plugin',
      ],
      links: { 'node_modules/ui-kit': lib },
      parent: path.dirname(lib),
    });
    const [rsbuild, vite, webpack] = await Promise.all([
      run(BIN.rsbuild(), ['build'], consumer),
      run(path.join(installed('vite'), 'bin/vite.js'), ['build'], consumer),
      run(path.join(consumer, 'build-webpack.mjs'), [], consumer),
    ]);
    builds = { rsbuild: rsbuild as RunResult, vite: vite as RunResult, webpack: webpack as RunResult };
  });

  test('the library builds: one module and one .vanilla.css file per style file', () => {
    expect(libBuild.ok, libBuild.log).toBe(true);
    expect(list(path.join(lib, 'dist'), '')).toEqual([
      'button.css.js',
      'button.css.js.vanilla.css',
      'index.js',
      'plain.css.js',
      'plain.css.js.vanilla.css',
      'theme.css.js',
      'theme.css.js.vanilla.css',
    ]);
  });

  test('Rsbuild + this plugin: the compiled modules are left alone, every library rule reaches the CSS', () => {
    const b = builds.rsbuild;
    expect(b.ok, b.log).toBe(true);
    const wanted = [...new Set(selectors(readAll(path.join(lib, 'dist'), '.css')))];
    expect(wanted.length).toBe(5);
    const css = readAll(path.join(consumer, 'dist-rsbuild'), '.css');
    const got = new Set(selectors(css));
    expect(wanted.filter((s) => !got.has(s))).toEqual([]);
    // The consumer's own style file is compiled.
    expect(css).toMatch(/display:\s*grid/);
    // The recipe runtime is the library's.
    expect(readAll(path.join(consumer, 'dist-rsbuild'), '.js')).toContain('defaultClassName');
  });

  // What the official plugins do with the same library (vite-plugin 5.2.6, webpack-plugin
  // 2.3.27): both compile the library's modules again and fail. Asserted so that a change
  // upstream is noticed.
  test('Vite + official plugin, webpack + official plugin: both fail on the compiled modules', () => {
    expect(builds.vite.ok).toBe(false);
    expect(builds.vite.log).toMatch(/theme\.css\.js\.vanilla\.css/);
    expect(builds.webpack.ok).toBe(false);
    expect(builds.webpack.log).toMatch(/No template for dependency: CssDependency/);
  });
});

// Rollup's default `assetFileNames` (`assets/[name]-[hash][extname]`): the imports name
// `./assets/button.css.js.vanilla-<hash>.css` (fix review 2).
describe('the same library with Rollup’s default asset names', () => {
  test('Rsbuild + this plugin: every library rule reaches the CSS', async () => {
    const lib = makeFixture('rollup-lib', {
      packages: ['@vanilla-extract/css', '@vanilla-extract/recipes', '@vanilla-extract/rollup-plugin', 'rollup'],
    });
    const libBuild = await run(path.join(installed('rollup'), 'dist/bin/rollup'), ['-c'], lib, {
      ROLLUP_DEFAULT_ASSETS: '1',
    });
    expect(libBuild.ok, libBuild.log).toBe(true);
    const assets = list(path.join(lib, 'dist/assets'), '.css');
    expect(assets).toEqual([
      expect.stringMatching(/^button\.css\.js\.vanilla-[\w-]+\.css$/),
      expect.stringMatching(/^plain\.css\.js\.vanilla-[\w-]+\.css$/),
      expect.stringMatching(/^theme\.css\.js\.vanilla-[\w-]+\.css$/),
    ]);
    const consumer = makeFixture('rslib-bundleless-ve-consumer', {
      packages: ['@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
      links: { 'node_modules/ui-kit': lib },
      parent: path.dirname(lib),
    });
    const b = await run(BIN.rsbuild(), ['build'], consumer);
    expect(b.ok, b.log).toBe(true);
    const wanted = [...new Set(selectors(readAll(path.join(lib, 'dist'), '.css')))];
    expect(wanted.length).toBe(5);
    const got = new Set(selectors(readAll(path.join(consumer, 'dist-rsbuild'), '.css')));
    expect(wanted.filter((s) => !got.has(s))).toEqual([]);
  });
});

// `assetFileNames: '[hash][extname]'`: the imports name `./<hash>.css`, without `.vanilla`
// (review of PR #2, 2.1). The app's JS imports only its own style file, which composes a
// class of the library: the library's CSS must come with that style file.
describe('the same library with hash-only asset names, composed by a style file', () => {
  let lib: string;
  let libCss: string[];

  beforeAll(async () => {
    lib = makeFixture('rollup-lib', {
      packages: ['@vanilla-extract/css', '@vanilla-extract/recipes', '@vanilla-extract/rollup-plugin', 'rollup'],
    });
    const libBuild = await run(path.join(installed('rollup'), 'dist/bin/rollup'), ['-c'], lib, {
      ROLLUP_HASH_ASSETS: '1',
    });
    expect(libBuild.ok, libBuild.log).toBe(true);
    libCss = list(path.join(lib, 'dist'), '.css');
    expect(libCss.filter((f) => f.includes('vanilla'))).toEqual([]);
  });

  const consumer = (exclude: boolean) => {
    const dir = makeFixture('rslib-bundleless-ve-consumer', {
      packages: ['@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
      links: { 'node_modules/ui-kit': lib },
    });
    fs.writeFileSync(
      path.join(dir, 'src/main.js'),
      `import { app } from './app.css.js';\ndocument.body.className = app;\n`,
    );
    fs.writeFileSync(
      path.join(dir, 'src/app.css.js'),
      `import { style } from '@vanilla-extract/css';\nimport { label } from 'ui-kit';\nexport const app = style([label, { display: 'grid' }]);\n`,
    );
    if (exclude) {
      fs.writeFileSync(
        path.join(dir, 'rsbuild.config.mjs'),
        fs
          .readFileSync(path.join(dir, 'rsbuild.config.mjs'), 'utf8')
          // Rspack reports the library's real path: the fixture directory.
          .replace(
            'pluginVanillaExtract()',
            'pluginVanillaExtract({ exclude: /[\\\\/]rollup-lib[\\\\/]dist[\\\\/]/ })',
          ),
      );
    }
    return dir;
  };

  const check = async (dir: string, files: string[]) => {
    const b = await run(BIN.rsbuild(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    const css = readAll(path.join(dir, 'dist-rsbuild'), '.css');
    const wanted = [...new Set(files.flatMap((f) => selectors(fs.readFileSync(path.join(lib, 'dist', f), 'utf8'))))];
    expect(wanted.length).toBeGreaterThan(0);
    const got = selectors(css);
    expect(wanted.filter((s) => !got.includes(s))).toEqual([]);
    // Before the style file's own rule, as the import order has it.
    for (const s of wanted) expect(got.indexOf(s)).toBeLessThan(got.findIndex((g) => !wanted.includes(g)));
    return css;
  };

  test('found by its recipe runtime: the CSS files button.css.js imports come along', async () => {
    const dir = consumer(false);
    const imported = [...fs.readFileSync(path.join(lib, 'dist/button.css.js'), 'utf8').matchAll(/'\.\/([^']+\.css)'/g)];
    expect(imported.length).toBe(2);
    await check(
      dir,
      imported.map((m) => m[1] as string),
    );
  });

  test('exclude: every module of the library is compiled output, all of its CSS comes along', async () => {
    await check(consumer(true), libCss);
  });
});

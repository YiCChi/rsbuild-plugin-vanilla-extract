// A library built by the official @vanilla-extract/rollup-plugin with `preserveModules`
// (fixtures/rollup-lib), consumed by apps that run a vanilla-extract integration. Its
// `dist/button.css.js` is compiled output: plain exports, an import of
// `./button.css.js.vanilla.css` (a real CSS file next to it), no file scope. Its name
// matches every integration's style-file filter.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { BIN, cleanup, installed, list, makeFixture, type RunResult, read, readAll, run } from './helpers/fixture';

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
// `./assets/button.css.js.vanilla-<hash>.css`.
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

// `assetFileNames: '[hash][extname]'`: the imports name `./<hash>.css`, without `.vanilla`.
// The app's JS imports only its own style file, which composes a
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

// An Rslib bundleless library (fixtures/rslib-bundleless-on-compiled) whose style file
// composes `label` of the compiled library. Its output replaces the style file with its
// exports, so the `ui-kit` import is gone: the style module imports copies of the CSS files
// of the compiled modules it ran (`_vanilla-extract/<name>-<hash>_css.css`), in cascade
// order, as the app build has them. `ui-kit` exports `.` only, as most libraries do.
describe('an Rslib bundleless library whose style file composes a class of the compiled library', () => {
  /** The side-effect imports (`import "x"` / `require("x")`) of a built module, in order. */
  const cssImports = (js: string): string[] =>
    [...js.matchAll(/\bimport\s*"([^"]+\.css)"|\brequire\("([^"]+\.css)"\)/g)].map((m) => (m[1] ?? m[2]) as string);

  /** Build `ui-kit`, then copy the library that uses it (`files`: extra sources). */
  const setup = async (files: Record<string, string> = {}) => {
    const lib = makeFixture('rollup-lib', {
      packages: ['@vanilla-extract/css', '@vanilla-extract/recipes', '@vanilla-extract/rollup-plugin', 'rollup'],
    });
    const libBuild = await run(path.join(installed('rollup'), 'dist/bin/rollup'), ['-c'], lib);
    expect(libBuild.ok, libBuild.log).toBe(true);
    const dir = makeFixture('rslib-bundleless-on-compiled', {
      packages: ['@rslib/core', '@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
      links: { 'node_modules/ui-kit': lib },
      parent: path.dirname(lib),
    });
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return { lib, dir };
  };

  /** Rules of `ui-kit`: every CSS file of its output (its index.js runs all of its modules). */
  const kitSelectors = (lib: string): string[] => [...new Set(selectors(readAll(path.join(lib, 'dist'), '.css')))];

  /** Every selector of `wanted` is in `css`, before the library's own rule (`display: grid`). */
  const expectBefore = (css: string, wanted: string[]) => {
    expect(wanted.length).toBe(5);
    const got = selectors(css);
    expect(wanted.filter((s) => !got.includes(s))).toEqual([]);
    const own = got.findIndex((s) => !wanted.includes(s));
    expect(own).toBeGreaterThan(-1);
    for (const s of wanted) expect(got.indexOf(s)).toBeLessThan(own);
    expect(css).toMatch(/display:\s*grid/);
  };

  test('built as an app, the style file brings the CSS of the compiled modules it ran', async () => {
    const { lib, dir } = await setup();
    const b = await run(BIN.rsbuild(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    expectBefore(readAll(path.join(dir, 'dist-app'), '.css'), kitSelectors(lib));
  });

  test('the style module imports copies of the CSS files, before its own; a consumer gets every rule in order', async () => {
    // A second style file that runs the same compiled modules: it shares their copies.
    const { lib, dir } = await setup({
      'src/other.css.ts': `import { style } from '@vanilla-extract/css';\nimport { plain } from 'ui-kit';\nexport const other = style([plain, { order: 2 }]);\n`,
      'src/index.ts': `export { kit } from './kit.css';\nexport { other } from './other.css';\n`,
    });
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    expect(b.log).not.toContain('[vanilla-extract]');
    for (const [js, out] of [
      ['kit_css.js', 'dist/esm'],
      ['kit_css.cjs', 'dist/cjs'],
    ] as const) {
      const copies = list(path.join(dir, out, '_vanilla-extract'), '');
      expect(copies).toEqual([
        expect.stringMatching(/^button-\w+_css\.css$/),
        expect.stringMatching(/^plain-\w+_css\.css$/),
        expect.stringMatching(/^theme-\w+_css\.css$/),
      ]);
      const byName = (n: string) => `./_vanilla-extract/${copies.find((c) => c.startsWith(`${n}-`))}`;
      // The order the compiled modules ran in: button.css.js imports theme.css.js first.
      const imports = [byName('theme'), byName('button'), byName('plain'), './kit_css.css'];
      expect(cssImports(read(dir, `${out}/${js}`))).toEqual(imports);
      expect(cssImports(read(dir, `${out}/${js.replace('kit', 'other')}`))).toEqual([
        ...imports.slice(0, 3),
        './other_css.css',
      ]);
      // Each copy is the compiled CSS file.
      for (const name of ['theme', 'button', 'plain']) {
        expect(selectors(read(dir, out, byName(name)))).toEqual(
          selectors(fs.readFileSync(path.join(lib, `dist/${name}.css.js.vanilla.css`), 'utf8')),
        );
      }
      // Nothing names the directory it was built in, in any spelling.
      const output = readAll(path.join(dir, out), '');
      const base = path.dirname(dir);
      for (const p of new Set([base, base.replaceAll('\\', '/'), JSON.stringify(base).slice(1, -1)]))
        expect(output).not.toContain(p);
    }

    const app = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/kit-ext': dir },
      parent: path.join(path.dirname(dir), 'app'),
    });
    fs.writeFileSync(
      path.join(app, 'src/index.js'),
      `import { kit } from 'kit-ext';\ndocument.body.className = kit;\n`,
    );
    const a = await run(BIN.rsbuild(), ['build'], app);
    expect(a.ok, a.log).toBe(true);
    expectBefore(readAll(path.join(app, 'dist'), '.css'), kitSelectors(lib));
  });

  test('url() in a compiled CSS file resolves from that file', async () => {
    // A hand-made compiled package: its style module imports a CSS file that names an asset.
    const { dir } = await setup({
      'node_modules/icons/package.json': JSON.stringify({
        name: 'icons',
        type: 'module',
        exports: { '.': './dist/icon.css.js' },
      }),
      'node_modules/icons/dist/icon.css.js': `import './icon.css.js.vanilla.css';\nexport const icon = 'icon_a';\n`,
      'node_modules/icons/dist/icon.css.js.vanilla.css': '.icon_a {\n  background: url(./star.svg);\n}\n',
      'node_modules/icons/dist/star.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'src/kit.css.ts': `import { style } from '@vanilla-extract/css';\nimport { icon } from 'icons';\nexport const kit = style([icon, { display: 'grid' }]);\n`,
    });
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    const [copy] = list(path.join(dir, 'dist/esm/_vanilla-extract'), '.css');
    expect(copy).toMatch(/^icon-\w+_css\.css$/);
    const css = read(dir, 'dist/esm/_vanilla-extract', copy as string);
    const url = /url\(([^)]+)\)/.exec(css)?.[1] as string;
    expect(url).toMatch(/star\.svg$/);
    expect(fs.existsSync(path.join(dir, 'dist/esm/_vanilla-extract', url))).toBe(true);
  });

  // One package file reached from two install locations (npm nesting, pnpm peer variants):
  // one copy, and with CSS source maps, one map that names `<package>/<path in it>`.
  test('CSS source maps: a package installed twice gives one copy and one map', async () => {
    const icons = {
      'package.json': JSON.stringify({ name: 'icons', type: 'module', exports: { '.': './dist/icon.css.js' } }),
      'dist/icon.css.js': `import './icon.css.js.vanilla.css';\nexport const icon = 'icon_a';\n`,
      'dist/icon.css.js.vanilla.css': '.icon_a {\n  color: teal;\n}\n',
    };
    const files: Record<string, string> = {
      'node_modules/wrap/package.json': JSON.stringify({
        name: 'wrap',
        type: 'module',
        exports: { '.': './index.js' },
      }),
      'node_modules/wrap/index.js': `export { icon as wrapped } from 'icons';\n`,
      'src/kit.css.ts': `import { style } from '@vanilla-extract/css';\nimport { icon } from 'icons';\nexport const kit = style([icon, { display: 'grid' }]);\n`,
      'src/other.css.ts': `import { style } from '@vanilla-extract/css';\nimport { wrapped } from 'wrap';\nexport const other = style([wrapped, { order: 2 }]);\n`,
      'src/index.ts': `export { kit } from './kit.css';\nexport { other } from './other.css';\n`,
      'rslib.config.mjs': `import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
export default defineConfig({
  lib: [
    { format: 'esm', bundle: false, dts: false, output: { distPath: { root: './dist/esm' } } },
    { format: 'cjs', bundle: false, dts: false, shims: { cjs: { 'import.meta.url': false } }, output: { distPath: { root: './dist/cjs' } } },
  ],
  output: { target: 'web', minify: false, sourceMap: { css: true } },
  plugins: [pluginVanillaExtract()],
});
`,
    };
    for (const [rel, text] of Object.entries(icons)) {
      files[`node_modules/icons/${rel}`] = text;
      files[`node_modules/wrap/node_modules/icons/${rel}`] = text;
    }
    const { dir } = await setup(files);
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    for (const [out, ext] of [
      ['dist/esm', 'js'],
      ['dist/cjs', 'cjs'],
    ] as const) {
      const copies = list(path.join(dir, out, '_vanilla-extract'), '');
      expect(copies).toEqual([
        expect.stringMatching(/^icon-\w+_css\.css$/),
        expect.stringMatching(/^icon-\w+_css\.css\.map$/),
      ]);
      const copy = `./_vanilla-extract/${copies[0]}`;
      expect(cssImports(read(dir, out, `kit_css.${ext}`))).toEqual([copy, './kit_css.css']);
      expect(cssImports(read(dir, out, `other_css.${ext}`))).toEqual([copy, './other_css.css']);
      expect(JSON.parse(read(dir, out, '_vanilla-extract', copies[1] as string)).sources).toEqual([
        'icons/dist/icon.css.js.vanilla.css',
      ]);
    }
  });

  test('a `.css` specifier that names a module (`./star.css` -> `star.css.js`): that module’s CSS comes along', async () => {
    const { dir } = await setup({
      // No `"type": "module"`: extensionless specifiers resolve.
      'node_modules/icons/package.json': JSON.stringify({ name: 'icons', exports: { '.': './dist/icon.css.js' } }),
      'node_modules/icons/dist/icon.css.js': `import './icon.css.js.vanilla.css';\nexport { star } from './star.css';\nexport const icon = 'icon_a';\n`,
      'node_modules/icons/dist/icon.css.js.vanilla.css': '.icon_a {\n  color: teal;\n}\n',
      'node_modules/icons/dist/star.css.js': `import './star.css.js.vanilla.css';\nexport const star = 'star_a';\n`,
      'node_modules/icons/dist/star.css.js.vanilla.css': '.star_a {\n  color: gold;\n}\n',
      'src/kit.css.ts': `import { style } from '@vanilla-extract/css';\nimport { icon, star } from 'icons';\nexport const kit = style([icon, star, { display: 'grid' }]);\n`,
    });
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    const copies = list(path.join(dir, 'dist/esm/_vanilla-extract'), '.css');
    expect(copies).toEqual([
      expect.stringMatching(/^icon-\w+_css\.css$/),
      expect.stringMatching(/^star-\w+_css\.css$/),
    ]);
    const css = readAll(path.join(dir, 'dist/esm/_vanilla-extract'), '.css');
    expect(css).toMatch(/\.icon_a\s*\{\s*color: teal/);
    expect(css).toMatch(/\.star_a\s*\{\s*color: gold/);
  });

  test('a relative @import in a compiled CSS file: a build error that names the file', async () => {
    const { dir } = await setup({
      'node_modules/icons/package.json': JSON.stringify({
        name: 'icons',
        type: 'module',
        exports: { '.': './dist/icon.css.js' },
      }),
      'node_modules/icons/dist/icon.css.js': `import './icon.css.js.vanilla.css';\nexport const icon = 'icon_a';\n`,
      'node_modules/icons/dist/icon.css.js.vanilla.css': '@import "./base.css";\n.icon_a {\n  color: teal;\n}\n',
      'node_modules/icons/dist/base.css': '.base { margin: 0; }\n',
      'src/kit.css.ts': `import { style } from '@vanilla-extract/css';\nimport { icon } from 'icons';\nexport const kit = style([icon, { display: 'grid' }]);\n`,
    });
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok).toBe(false);
    expect(b.log).toContain('[vanilla-extract] src/kit.css.ts runs compiled output that imports');
    expect(b.log).toContain('node_modules/icons/dist/icon.css.js.vanilla.css');
    expect(b.log).toContain('`@import "./base.css"`');
  });

  test('compiled output in the library’s own source: its CSS file is imported where Rslib emits it', async () => {
    const { dir } = await setup({
      'src/legacy/tokens.css.js': `import './tokens.css.js.vanilla.css';\nexport const tokens = 'tokens_a';\n`,
      'src/legacy/tokens.css.js.vanilla.css': '.tokens_a {\n  letter-spacing: 1px;\n}\n',
      'src/kit.css.ts': `import { style } from '@vanilla-extract/css';\nimport { tokens } from './legacy/tokens.css.js';\nexport const kit = style([tokens, { display: 'grid' }]);\n`,
    });
    const b = await run(BIN.rslib(), ['build'], dir);
    expect(b.ok, b.log).toBe(true);
    expect(list(path.join(dir, 'dist/esm/_vanilla-extract'), '')).toEqual([]);
    const imports = cssImports(read(dir, 'dist/esm/kit_css.js'));
    expect(imports).toEqual(['./legacy/tokens.css.js.vanilla.css', './kit_css.css']);
    expect(read(dir, 'dist/esm', imports[0] as string)).toMatch(/\.tokens_a\s*\{\s*letter-spacing: 1px/);
  });
});

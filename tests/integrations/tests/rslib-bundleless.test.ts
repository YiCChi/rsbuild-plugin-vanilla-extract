// Rslib bundleless output (design §5): a component library whose style
// files become `<name>_css.js` + `<name>_css.css`, consumed by a plain Rsbuild app (ESM)
// and a bare Rspack build (CommonJS), neither with a vanilla-extract plugin, and by
// consumers that do run a vanilla-extract integration (this plugin, the official Vite and
// webpack plugins), which must leave the compiled output alone.
//
// The library (fixtures/rslib-bundleless) has a theme, a style file two others depend on
// (`shared.css.ts`, whose outline-offset the button overrides: cascade order), a recipe, a
// file with only global styles, a class without rules, an asset used in CSS and exported,
// and plain modules. LIB_VARIANT (JSON) switches its config per test.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { type ManagedProcess, sleep, startNode, trackChild } from '@rsbuild-plugin-vanilla-extract/harness';
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { closeBrowser, launchError, type Probe, probe, serveStatic } from './helpers/browser';
import {
  BIN,
  childEnv,
  cleanup,
  cssImports,
  FIXTURE_PACKAGES,
  installed,
  link,
  list,
  makeFixture,
  type RunResult,
  read,
  readAll,
  ruleOf,
  run,
  selectors,
} from './helpers/fixture';

afterAll(async () => {
  await closeBrowser();
  cleanup();
});

const LIB_PACKAGES = [
  '@rslib/core',
  'rsbuild-plugin-vanilla-extract',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  'typescript',
];

const variant = (v: object): Record<string, string> => ({ LIB_VARIANT: JSON.stringify(v) });
const esmOnly = (extra: object = {}) => [{ format: 'esm', bundle: false, dts: false, ...extra }];

/** Build the library fixture (one fresh copy per call) with a LIB_VARIANT. */
async function buildLib(v?: object): Promise<{ dir: string; r: RunResult }> {
  const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
  const r = await run(BIN.rslib(), ['build'], dir, v ? variant(v) : {});
  if (!r.ok) console.log(r.log);
  return { dir, r };
}

/** Point the package at a single-format `dist/` (the variants' layout). */
function singleDist(dir: string): void {
  const pkg = JSON.parse(read(dir, 'package.json'));
  const out = { ...pkg, exports: { '.': './dist/index.js' }, sideEffects: ['*.css', '*_css.js', './dist/index.js'] };
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(out));
}

// What a consumer gets from the library, read in Node: CSS and SVG imports stubbed.
const HOOKS = `export async function load(url, context, next) {
  if (/\\.(css|svg)$/.test(url)) return { format: 'module', shortCircuit: true, source: url.endsWith('.svg') ? 'export default "logo.svg"' : '' };
  return next(url, context);
}`;
const PROBE = `const out = {
  themeClass: m.themeClass, vars: m.vars, label: m.label, focusRing: m.focusRing, card: m.card,
  button: { classNames: m.button.classNames, sm: m.button(), lg: m.button({ size: 'lg' }) },
  html: m.buttonHtml('Buy', 'lg') + m.cardHtml('Card'),
};
process.stdout.write(JSON.stringify(out));`;

interface Exports {
  themeClass: string;
  vars: { color: { brand: string; text: string; surface: string }; space: { md: string } };
  label: string;
  focusRing: string;
  card: string;
  button: { classNames: { base: string; variants: Record<string, Record<string, string>> }; sm: string; lg: string };
  html: string;
}

function libExports(file: string): Promise<Exports> {
  const load = file.endsWith('.cjs')
    ? `import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require.extensions['.css'] = () => {};
require.extensions['.svg'] = (mod) => { mod.exports = 'logo.svg'; };
const m = require(${JSON.stringify(file)});`
    : `import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(${JSON.stringify(HOOKS)}));
const m = await import(${JSON.stringify(pathToFileURL(file).href)});`;
  return new Promise((resolve, reject) => {
    const p = trackChild(
      spawn(process.execPath, ['--input-type=module', '-e', `${load}\n${PROBE}`], { env: childEnv() }),
    );
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      err += d;
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`${file}: ${err}`))));
  });
}

/** Rule blocks of a stylesheet, normalized (whitespace) and sorted: CSS compared as a multiset. */
const rules = (css: string): string[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(
      (m) =>
        `${(m[1] as string).trim().replace(/\s+/g, ' ')}{${(m[2] as string).replace(/\s+/g, '').replace(/;$/, '')}}`,
    )
    .sort();

/** How often `.cls {` starts a rule in `css`. */
const ruleCount = (css: string, cls: string): number =>
  css.match(new RegExp(`\\.${cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`, 'g'))?.length ?? 0;

// Declarations keep the source names (`button.css.d.ts`: what TypeScript resolves
// `./button.css.js` to); the JS of style files is `<name>_css.js`.
const ESM_TREE: string[] = [
  'button/button.css.d.ts',
  'button/button_css.js',
  'button/button.d.ts',
  'button/button.js',
  'button/button_css.css',
  'card/card.css.d.ts',
  'card/card_css.js',
  'card/card.d.ts',
  'card/card.js',
  'card/card_css.css',
  'card/logo.js',
  'global.css.d.ts',
  'global_css.js',
  'global_css.css',
  'index.d.ts',
  'index.js',
  'marker.css.d.ts',
  'marker_css.js',
  'shared.css.d.ts',
  'shared_css.js',
  'shared_css.css',
  'static/svg/logo.svg',
  'theme/theme.css.d.ts',
  'theme/theme_css.js',
  'theme/theme_css.css',
  'theme/tokens.d.ts',
  'theme/tokens.js',
];
// Declarations of `<name>_css.js` (shims re-exporting `<name>.css.d.ts`), with dts on.
ESM_TREE.push(...ESM_TREE.filter((f) => f.endsWith('_css.js')).map((f) => f.replace(/\.js$/, '.d.ts')));
ESM_TREE.sort();
const CJS_TREE = ESM_TREE.filter((f) => !f.endsWith('.d.ts'))
  .map((f) => f.replace(/\.js$/, '.cjs'))
  .sort();

// The CSS files each style module imports, in order: the scopes its evaluation produced.
// The marker's scope has no CSS: no file, no import of one.
const IMPORTS: Record<string, string[]> = {
  global_css: ['./global_css.css'],
  'theme/theme_css': ['./theme_css.css'],
  shared_css: ['./theme/theme_css.css', './shared_css.css'],
  'button/button_css': ['../theme/theme_css.css', '../shared_css.css', './button_css.css'],
  'card/card_css': ['../theme/theme_css.css', '../shared_css.css', './card_css.css'],
  marker_css: [],
};

const STYLED = {
  button: [
    'color',
    'font-size',
    'padding-top',
    'border-top-left-radius',
    'outline-style',
    'outline-width',
    'outline-offset',
  ],
  'button span': ['font-weight'],
  section: ['background-color', 'background-image', 'padding-top', 'box-sizing', 'outline-offset'],
  body: ['margin-top', 'font-family'],
};

function expectStyled({ errors, elements }: Probe): void {
  expect(errors).toEqual([]);
  expect(elements.button?.style).toEqual({
    color: 'rgb(255, 105, 180)',
    'font-size': '20px',
    'padding-top': '12px',
    'border-top-left-radius': '4px',
    'outline-style': 'solid',
    'outline-width': '2px',
    // The button's own rule after the shared focus ring's (same specificity).
    'outline-offset': '4px',
  });
  expect(elements['button span']?.style).toEqual({ 'font-weight': '700' });
  expect(elements.section?.style['background-color']).toBe('rgb(240, 248, 255)');
  // Inlined by Rsbuild (data URI) or a file (Rspack's asset/resource): a load error would be in `errors`.
  expect(elements.section?.style['background-image']).toMatch(
    /^url\("(?:data:image\/svg\+xml;base64,PHN2Z|http:\/\/127\.0\.0\.1:\d+\/.+\.svg")/,
  );
  expect(elements.section?.style['padding-top']).toBe('16px');
  expect(elements.section?.style['outline-offset']).toBe('2px');
  // The theme's globalStyle(`${themeClass} *`) and the global-only style file.
  expect(elements.section?.style['box-sizing']).toBe('border-box');
  expect(elements.body?.style['margin-top']).toBe('0px');
  expect(elements.body?.style['font-family']).toMatch(/^system-ui/);
}

describe('ESM (with dts) and CJS, target web', () => {
  let lib: string;
  let libBuild: RunResult;
  let app: string;
  let appBuild: RunResult;
  let bare: string;
  let bareBuild: RunResult;
  let esm: Exports;

  beforeAll(async () => {
    ({ dir: lib, r: libBuild } = await buildLib());
    if (!libBuild.ok) return;
    esm = await libExports(path.join(lib, 'dist/esm/index.js'));
    const parent = path.dirname(lib);
    app = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': lib },
      parent,
    });
    bare = makeFixture('rslib-bundleless-rspack', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': lib },
      parent,
    });
    [appBuild, bareBuild] = await Promise.all([
      run(BIN.rsbuild(), ['build'], app),
      run(path.join(bare, 'build.mjs'), [], bare),
    ]);
    console.log(
      `[rslib bundleless] library ${libBuild.seconds}s, Rsbuild consumer ${appBuild.seconds}s, Rspack consumer ${bareBuild.seconds}s`,
    );
  });

  test('builds; the output mirrors src/: a _css.js and a <name>_css.css per style file, no other chunk', () => {
    expect(libBuild.ok).toBe(true);
    expect(libBuild.log).not.toMatch(/\berror\b/i);
    expect(list(path.join(lib, 'dist/esm'), '')).toEqual(ESM_TREE);
    expect(list(path.join(lib, 'dist/cjs'), '')).toEqual(CJS_TREE);
    // No file matches the style-file filter of vanilla-extract integrations.
    for (const f of [...ESM_TREE, ...CJS_TREE]) expect(f).not.toMatch(/\.css\.(js|cjs|mjs|jsx|ts|tsx)$/);
    // Importers reach the renamed modules.
    expect(read(lib, 'dist/esm/index.js')).toContain('from "./button/button_css.js"');
    expect(read(lib, 'dist/cjs/index.cjs')).toContain('require("./button/button_css.cjs")');
  });

  test('the output does not depend on where it was built (no build paths, no environment key)', () => {
    for (const f of list(path.join(lib, 'dist'), '')) {
      const text = read(lib, 'dist', f);
      expect(text, f).not.toContain(path.dirname(lib));
      expect(text, f).not.toMatch(/key=|node_modules\/|css-loader\.js/);
    }
  });

  test('each style module imports the CSS file of every scope it uses, in scope order', () => {
    for (const [mod, imports] of Object.entries(IMPORTS)) {
      expect(cssImports(read(lib, `dist/esm/${mod}.js`)), `${mod}.js`).toEqual(imports);
      expect(cssImports(read(lib, `dist/cjs/${mod}.cjs`)), `${mod}.cjs`).toEqual(imports);
    }
    // Modules that are not style files import no CSS.
    for (const mod of ['index', 'button/button', 'card/card', 'theme/tokens'])
      expect(cssImports(read(lib, `dist/esm/${mod}.js`)), mod).toEqual([]);
    // The exported asset is an import of Rslib's asset module.
    expect(read(lib, 'dist/esm/card/card_css.js')).toMatch(/^import logo from "\.\/logo\.js";$/m);
  });

  test('the CSS of a scope is emitted once, by the file that defines it; ESM and CJS CSS are identical', () => {
    const esmCss = list(path.join(lib, 'dist/esm'), '.css');
    for (const f of esmCss) expect(read(lib, 'dist/cjs', f), f).toBe(read(lib, 'dist/esm', f));
    const all = readAll(path.join(lib, 'dist/esm'), '.css');
    const { base, variants } = esm.button.classNames;
    const lg = variants.size?.lg as string;
    for (const cls of [esm.themeClass, esm.focusRing, esm.label, base, lg, esm.card.split(' ')[0] as string])
      expect(ruleCount(all, cls), cls).toBe(1);
    const brand = esm.vars.color.brand.slice(4, -1);
    expect(ruleOf(read(lib, 'dist/esm/theme/theme_css.css'), esm.themeClass)).toContain(`${brand}:#ff69b4`);
    expect(ruleOf(read(lib, 'dist/esm/shared_css.css'), esm.focusRing)).toBe(
      `outline:2px solid var(${brand});outline-offset:2px;`,
    );
    expect(ruleOf(read(lib, 'dist/esm/button/button_css.css'), lg)).toBe('font-size:20px;');
    expect(read(lib, 'dist/esm/global_css.css')).toMatch(/^body \{\s*margin: 0;\s*font-family: system-ui/);
    // url() of the asset, relative to the CSS file, and the asset emitted by Rslib.
    expect(read(lib, 'dist/esm/card/card_css.css')).toContain('url(../static/svg/logo.svg)');
  });

  test('exports: short identifiers, the same from ESM and CJS', async () => {
    expect(esm.themeClass).toMatch(/^_?[a-z0-9]+$/);
    // The recipe's base class composes the shared focus ring and the marker (no rules).
    const { base, variants } = esm.button.classNames;
    expect(esm.button.lg.split(' ')).toEqual([base, esm.focusRing, expect.any(String), variants.size?.lg]);
    expect(esm.card.split(' ')).toEqual([expect.stringMatching(/^_?[a-z0-9]+$/), esm.focusRing]);
    expect(await libExports(path.join(lib, 'dist/cjs/index.cjs'))).toEqual(esm);
  });

  test('dts: declarations next to each module, and a consumer type-checks against them', async () => {
    expect(read(lib, 'dist/esm/index.d.ts')).toContain(`export { button, label } from './button/button.css.js';`);
    expect(read(lib, 'dist/esm/button/button.css.d.ts')).toMatch(
      /export declare const label: string;[\s\S]*export declare const button: import\("@vanilla-extract\/recipes"\)\.RuntimeFn</,
    );
    const consumer = path.join(path.dirname(lib), 'types-consumer');
    fs.mkdirSync(path.join(consumer, 'node_modules'), { recursive: true });
    fs.symlinkSync(lib, path.join(consumer, 'node_modules/ve-kit'), 'junction');
    fs.writeFileSync(
      path.join(consumer, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'ESNext',
          moduleResolution: 'bundler',
          skipLibCheck: false,
        },
        files: ['index.ts'],
      }),
    );
    fs.writeFileSync(
      path.join(consumer, 'index.ts'),
      `import { button, label, vars } from 've-kit';
export const a: string = button({ size: 'lg' });
export const b: string = label + vars.color.brand;
// @ts-expect-error: not a variant of the recipe
button({ size: 'xl' });
`,
    );
    const tsc = await run(path.join(installed('typescript'), 'bin/tsc'), ['-p', consumer], consumer);
    expect(tsc.log).toBe('');
    expect(tsc.ok).toBe(true);
  });

  // Deep imports: `ve-kit/theme/theme.css` through the package's `"./*.css"` export (types:
  // the source's declarations, code: `theme_css.js`), and `ve-kit/theme/theme_css` through
  // `"./*"` (types: the `theme_css.d.ts` shim). Type-checked under the three module
  // resolutions that read `exports`, and bundled.
  test('subpath imports of style modules type-check (bundler, node16, nodenext) and bundle', async () => {
    const consumer = path.join(path.dirname(lib), 'subpath-consumer');
    fs.mkdirSync(path.join(consumer, 'src'), { recursive: true });
    link(path.join(consumer, 'node_modules/ve-kit'), lib);
    fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'subpath-consumer', type: 'module' }));
    fs.writeFileSync(
      path.join(consumer, 'src/index.ts'),
      `import { vars } from 've-kit/theme/theme.css';
import { themeClass } from 've-kit/theme/theme_css';
import { button } from 've-kit/button/button.css';
export const a: string = vars.color.brand + themeClass + button({ size: 'lg' });
// @ts-expect-error: not a variant of the recipe
button({ size: 'xl' });
`,
    );
    for (const resolution of ['bundler', 'node16', 'nodenext']) {
      const module = resolution === 'bundler' ? 'ESNext' : resolution;
      fs.writeFileSync(
        path.join(consumer, `tsconfig.${resolution}.json`),
        JSON.stringify({
          compilerOptions: { strict: true, noEmit: true, module, moduleResolution: resolution, skipLibCheck: false },
          files: ['src/index.ts'],
        }),
      );
      const tsc = await run(
        path.join(installed('typescript'), 'bin/tsc'),
        ['-p', `tsconfig.${resolution}.json`],
        consumer,
      );
      expect(tsc.log, resolution).toBe('');
      expect(tsc.ok, resolution).toBe(true);
    }
    for (const f of ['theme/theme_css.d.ts', 'button/button_css.d.ts'])
      expect(read(lib, 'dist/esm', f)).toBe(`export * from "./${path.posix.basename(f, '_css.d.ts')}.css.js";\n`);
    fs.mkdirSync(path.join(path.dirname(lib), 'subpath-app'));
    const app = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': lib },
      parent: path.join(path.dirname(lib), 'subpath-app'),
    });
    fs.writeFileSync(
      path.join(app, 'src/index.js'),
      `import { vars } from 've-kit/theme/theme.css';
import { themeClass } from 've-kit/theme/theme_css';
document.body.className = themeClass;
document.body.style.color = vars.color.brand;
`,
    );
    const b = await run(BIN.rsbuild(), ['build'], app);
    expect(b.ok, b.log).toBe(true);
    expect(readAll(path.join(app, 'dist'), '.js')).toContain(JSON.stringify(esm.themeClass));
    expect(ruleCount(readAll(path.join(app, 'dist'), '.css'), esm.themeClass)).toBe(1);
  });

  test('consumers without the plugin: an Rsbuild app (ESM) and a bare Rspack build (CJS) build and get every rule once', () => {
    expect(appBuild.ok, appBuild.log).toBe(true);
    expect(bareBuild.ok, bareBuild.log).toBe(true);
    const appCss = readAll(path.join(app, 'dist'), '.css');
    const bareCss = readAll(path.join(bare, 'dist'), '.css');
    for (const css of [appCss, bareCss]) {
      const { base, variants } = esm.button.classNames;
      for (const cls of [esm.themeClass, esm.focusRing, esm.label, base, variants.size?.lg as string])
        expect(ruleCount(css, cls), cls).toBe(1);
      expect(css).toMatch(/body\s*\{\s*margin:\s*0/);
    }
  });

  test.skipIf(Boolean(launchError))('the Rsbuild app renders with the library styles', async () => {
    const server = await serveStatic(path.join(app, 'dist'));
    try {
      expectStyled(await probe(`${server.url}/`, 'section', STYLED));
    } finally {
      await server.close();
    }
  });

  test.skipIf(Boolean(launchError))('the bare Rspack build renders with the library styles', async () => {
    const server = await serveStatic(path.join(bare, 'dist'));
    try {
      expectStyled(await probe(`${server.url}/`, 'section', STYLED));
    } finally {
      await server.close();
    }
  });

  // Consumers drop modules the package's `sideEffects` marks as free of side effects when
  // none of their exports are used. A file with only global styles has no exports, and the
  // entry imports it for its side effect only (`import './global.css'`).
  test.each([
    ['without "*_css.js"', ['*.css', '*_css.cjs', './dist/esm/index.js', './dist/cjs/index.cjs']],
    ['without the entry', ['*.css', '*_css.js', '*_css.cjs']],
  ])('sideEffects %s: the consumer drops the global styles', async (_, sideEffects) => {
    const copy = makeFixture('rslib-bundleless', { packages: ['@vanilla-extract/recipes'] });
    fs.cpSync(path.join(lib, 'dist'), path.join(copy, 'dist'), { recursive: true });
    const pkg = JSON.parse(read(copy, 'package.json'));
    fs.writeFileSync(path.join(copy, 'package.json'), JSON.stringify({ ...pkg, sideEffects }));
    const consumer = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': copy },
      parent: path.dirname(copy),
    });
    const r = await run(BIN.rsbuild(), ['build'], consumer);
    expect(r.ok).toBe(true);
    const css = readAll(path.join(consumer, 'dist'), '.css');
    expect(css).not.toMatch(/body\s*\{/);
    expect(ruleCount(css, esm.focusRing)).toBe(1);
  });
});

describe('variants', () => {
  test('same class names and CSS as the bundle-mode build of the same library', async () => {
    const [bundleless, bundle] = await Promise.all([
      buildLib({ lib: esmOnly() }),
      buildLib({ lib: [{ format: 'esm', bundle: true, dts: false, source: { entry: { index: './src/index.ts' } } }] }),
    ]);
    expect(bundleless.r.ok && bundle.r.ok).toBe(true);
    expect(list(path.join(bundle.dir, 'dist'), '.css')).toEqual(['index.css']);
    expect(await libExports(path.join(bundleless.dir, 'dist/index.js'))).toEqual(
      await libExports(path.join(bundle.dir, 'dist/index.js')),
    );
    // Same rules; the bundle's url() points from dist/ instead of dist/card/.
    const bundleCss = read(bundle.dir, 'dist/index.css').replace('url(./static/', 'url(../static/');
    expect(rules(readAll(path.join(bundleless.dir, 'dist'), '.css'))).toEqual(rules(bundleCss));
  });

  test('debug identifiers: the same names as the bundle-mode build', async () => {
    const plugin = { identifiers: 'debug' };
    const [bundleless, bundle] = await Promise.all([
      buildLib({ plugin, lib: esmOnly(), output: { sourceMap: { css: true } } }),
      buildLib({
        plugin,
        lib: [{ format: 'esm', bundle: true, dts: false, source: { entry: { index: './src/index.ts' } } }],
      }),
    ]);
    const m = await libExports(path.join(bundleless.dir, 'dist/index.js'));
    expect(m).toEqual(await libExports(path.join(bundle.dir, 'dist/index.js')));
    expect(m.button.lg).toMatch(
      /^button_button__\w+ shared_focusRing__\w+ marker_marker__\w+ button_button_size_lg__\w+$/,
    );
    expect(ruleOf(read(bundleless.dir, 'dist/shared_css.css'), m.focusRing)).toContain('outline:2px solid');
    // CSS source maps follow the renamed files.
    expect(read(bundleless.dir, 'dist/shared_css.css')).toMatch(/\/\*# sourceMappingURL=shared_css\.css\.map \*\/\s*$/);
    expect(JSON.parse(read(bundleless.dir, 'dist/shared_css.css.map')).version).toBe(3);
  });

  test('redirect options, minified CSS with a banner: extensionless imports still reach the style modules', async () => {
    const { dir, r } = await buildLib({
      minify: true,
      lib: esmOnly({
        redirect: { js: { extension: false }, style: { path: false, extension: false } },
        // `/*!`: minifiers keep it.
        banner: { css: '/*! ve-kit */' },
      }),
    });
    expect(r.ok).toBe(true);
    // Extensionless: `./button/button_css` resolves to button_css.js (there is no file of that
    // name without extension).
    expect(read(dir, 'dist/index.js')).toMatch(/from\s*"\.\/button\/button_css"/);
    expect(cssImports(read(dir, 'dist/button/button_css.js'))).toEqual(IMPORTS['button/button_css']);
    const css = read(dir, 'dist/button/button_css.css');
    expect(css.startsWith('/*! ve-kit */\n.')).toBe(true);

    const app = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': dir },
      parent: path.dirname(dir),
    });
    singleDist(dir);
    const appBuild = await run(BIN.rsbuild(), ['build'], app);
    expect(appBuild.ok, appBuild.log).toBe(true);
    if (launchError) return;
    const server = await serveStatic(path.join(app, 'dist'));
    try {
      expectStyled(await probe(`${server.url}/`, 'section', STYLED));
    } finally {
      await server.close();
    }
  });

  test('target node: class names without CSS; with output.emitCss, the same CSS files as for web', async () => {
    const [node, emit] = await Promise.all([
      buildLib({ target: 'node', lib: esmOnly() }),
      buildLib({ target: 'node', output: { emitCss: true }, lib: esmOnly() }),
    ]);
    expect(list(path.join(node.dir, 'dist'), '.css')).toEqual([]);
    for (const mod of Object.keys(IMPORTS)) expect(cssImports(read(node.dir, `dist/${mod}.js`))).toEqual([]);
    expect(list(path.join(emit.dir, 'dist'), '.css')).toEqual(ESM_TREE.filter((f) => f.endsWith('.css')));
    for (const [mod, imports] of Object.entries(IMPORTS))
      expect(cssImports(read(emit.dir, `dist/${mod}.js`))).toEqual(imports);
    expect(await libExports(path.join(node.dir, 'dist/index.js'))).toEqual(
      await libExports(path.join(emit.dir, 'dist/index.js')),
    );
  });

  // A scope no entry emits (a style file outside Rslib's root, or left out of its entries)
  // gets one CSS file of its own, imported where the scope comes, by every style file using
  // it: the same cascade as a bundle build. Here `outside/base.css.ts` (with an asset) is
  // composed by the button and the card, which override its padding and color.
  test('style files outside Rslib’s root or left out of its entries: one CSS file each, same cascade as a bundle', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    fs.mkdirSync(path.join(dir, 'outside'), { recursive: true });
    fs.copyFileSync(path.join(dir, 'src/card/logo.svg'), path.join(dir, 'outside/dot.svg'));
    fs.writeFileSync(
      path.join(dir, 'outside/base.css.ts'),
      `import { style } from '@vanilla-extract/css';
import dot from './dot.svg';
export const base = style({ padding: 1, color: 'rgb(1, 2, 3)', backgroundImage: \`url(\${dot})\` });
`,
    );
    const edit = (f: string, from: string, to: string) => {
      const file = path.join(dir, f);
      fs.writeFileSync(file, read(file).replace(from, to));
    };
    edit(
      'src/button/button.css.ts',
      "import { marker } from '../marker.css';",
      "import { marker } from '../marker.css';\nimport { base } from '../../outside/base.css';",
    );
    edit('src/button/button.css.ts', 'base: [focusRing, marker, {', 'base: [base, focusRing, marker, {');
    edit(
      'src/card/card.css.ts',
      "import { focusRing } from '../shared.css';",
      "import { base } from '../../outside/base.css';\nimport { focusRing } from '../shared.css';",
    );
    edit(
      'src/card/card.css.ts',
      'export const card = style([\n  focusRing,',
      'export const card = style([\n  base,\n  focusRing,',
    );
    // shared.css.ts stays a dependency of the button and the card, but is no entry.
    edit('src/index.ts', "export { focusRing } from './shared.css';\n", '');
    const r = await run(
      BIN.rslib(),
      ['build'],
      dir,
      variant({
        output: { sourceMap: { css: true } },
        lib: esmOnly({ source: { entry: { index: ['./src/**', '!./src/shared.css.ts'] } } }),
      }),
    );
    expect(r.ok, r.log).toBe(true);
    const shared = list(path.join(dir, 'dist/_vanilla-extract'), '.css');
    expect(shared).toEqual([
      expect.stringMatching(/^base-\w+_css\.css$/),
      expect.stringMatching(/^shared-\w+_css\.css$/),
    ]);
    const [baseCss, sharedCss] = shared.map((f) => `_vanilla-extract/${f}`) as [string, string];
    expect(list(path.join(dir, 'dist'), '').filter((f) => /shared(_css)?\.|outside|base\./.test(f))).toEqual([]);
    for (const mod of ['button/button_css', 'card/card_css'])
      expect(cssImports(read(dir, `dist/${mod}.js`)), mod).toEqual([
        `../${baseCss}`,
        '../theme/theme_css.css',
        `../${sharedCss}`,
        `./${path.posix.basename(mod)}.css`,
      ]);
    // The asset, relative to the shared file.
    expect(read(dir, 'dist', baseCss)).toMatch(/url\(\.\.\/static\/svg\/dot\.svg\)/);
    // Its source map (emitted by both importers) names the scope's source file.
    expect(JSON.parse(read(dir, 'dist', `${baseCss}.map`)).sources).toEqual(['../../outside/base.css.ts']);
    expect(read(dir, 'dist', baseCss)).toContain(`sourceMappingURL=${path.posix.basename(baseCss)}.map`);
    expect(fs.existsSync(path.join(dir, 'dist/static/svg/dot.svg'))).toBe(true);

    const app = makeFixture('rslib-bundleless-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-kit': dir },
      parent: path.dirname(dir),
    });
    singleDist(dir);
    const appBuild = await run(BIN.rsbuild(), ['build'], app);
    expect(appBuild.ok, appBuild.log).toBe(true);
    const m = await libExports(path.join(dir, 'dist/index.js'));
    const base = m.card.split(' ')[1] as string;
    expect(ruleCount(readAll(path.join(app, 'dist'), '.css'), base)).toBe(1);
    if (launchError) return;
    const server = await serveStatic(path.join(app, 'dist'));
    try {
      const { errors, elements } = await probe(`${server.url}/`, 'section', {
        button: ['padding-top', 'color', 'outline-offset'],
        section: ['padding-top', 'color', 'background-image'],
      });
      expect(errors).toEqual([]);
      // The own rules win over base (padding, color) and shared (outline-offset) in both.
      expect(elements.button?.style).toEqual({
        'padding-top': '12px',
        color: 'rgb(255, 105, 180)',
        'outline-offset': '4px',
      });
      expect(elements.section?.style['padding-top']).toBe('16px');
      expect(elements.section?.style.color).toBe('rgb(1, 2, 3)');
    } finally {
      await server.close();
    }
  });

  // The map of a `_vanilla-extract/` CSS file names its source relative to
  // where the map is written (here `dist/esm/`, deeper than `src/`).
  test('the source map of a _vanilla-extract/ CSS file: sources relative to the output', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    fs.writeFileSync(
      path.join(dir, 'outside/base.css.ts'),
      `import { style } from '@vanilla-extract/css';\nexport const base = style({ padding: 1 });\n`,
    );
    const file = path.join(dir, 'src/button/button.css.ts');
    fs.writeFileSync(
      file,
      read(file)
        .replace(
          "import { marker } from '../marker.css';",
          "import { marker } from '../marker.css';\nimport { base } from '../../outside/base.css';",
        )
        .replace('base: [focusRing, marker, {', 'base: [base, focusRing, marker, {'),
    );
    const out = path.join(dir, 'dist/esm');
    const r = await run(
      BIN.rslib(),
      ['build'],
      dir,
      variant({ output: { sourceMap: { css: true } }, lib: esmOnly({ output: { distPath: { root: './dist/esm' } } }) }),
    );
    expect(r.ok, r.log).toBe(true);
    const maps = list(path.join(out, '_vanilla-extract'), '.css.map');
    expect(maps).toEqual([expect.stringMatching(/^base-\w+_css\.css\.map$/)]);
    const map = maps[0] as string;
    const json = JSON.parse(read(out, '_vanilla-extract', map)) as { sources: string[]; file?: string };
    // Whatever the extraction loader wrote for the emitting style file: dropped.
    expect(json.file).toBe(undefined);
    expect(json.sources).toHaveLength(1);
    expect(path.resolve(out, '_vanilla-extract', json.sources[0] as string)).toBe(
      path.join(dir, 'outside/base.css.ts'),
    );
  });

  test('a source file whose output would collide with a style file’s: a build error naming both, warm cache too', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    // A warm persistent cache first: the new file must still be seen.
    expect((await run(BIN.rslib(), ['build'], dir, variant({ lib: esmOnly() }))).ok).toBe(true);
    fs.writeFileSync(path.join(dir, 'src/card/card_css.scss'), '.x { color: red; }\n');
    const r = await run(BIN.rslib(), ['build'], dir, variant({ lib: esmOnly() }));
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(
      /\[vanilla-extract\] src\/card\/card\.css\.ts becomes card_css\.\{js,css\}[^\n]*src\/card\/card_css\.scss/,
    );
  });

  // Another loader that renames the CSS files the extraction loader emits (it wraps the
  // loader context's emitFile ahead of this plugin): the style modules' imports would point
  // at nothing. The build fails and says so.
  test('a CSS file renamed behind the plugin’s back: the build fails naming the dangling import', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    fs.writeFileSync(
      path.join(dir, 'rename-loader.cjs'),
      `module.exports = function (source) { return source; };
module.exports.pitch = function () {
  const emit = this.emitFile;
  this.emitFile = (name, ...rest) => emit.call(this, name.replace(/\\.css$/, '.min.css'), ...rest);
};
`,
    );
    fs.writeFileSync(
      path.join(dir, 'rslib.rename.mjs'),
      `import { fileURLToPath } from 'node:url';
import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
const rename = {
  name: 'rename-css',
  setup(api) {
    api.modifyRspackConfig((config) => {
      config.module.rules.unshift({ test: /\\.css$/, enforce: 'post', use: [{ loader: fileURLToPath(new URL('./rename-loader.cjs', import.meta.url)) }] });
    });
  },
};
export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false }],
  output: { target: 'web' },
  plugins: [pluginVanillaExtract(), rename],
});
`,
    );
    const r = await run(BIN.rslib(), ['build', '-c', 'rslib.rename.mjs'], dir);
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(
      /\[vanilla-extract\] button\/button_css\.js imports \.\/button_css\.css, which this build did not emit/,
    );
  });

  test('`tools.rspack` replacing output.filename, a user RegExp external for CSS: style modules still named and imported right', async () => {
    const [tools, regexp] = await Promise.all([
      buildLib({ lib: esmOnly(), tools: { rspack: { output: { filename: '[name].js' } } } }),
      buildLib({ lib: esmOnly(), cssExternal: true }),
    ]);
    for (const { dir, r } of [tools, regexp]) {
      expect(r.ok, r.log).toBe(true);
      expect(fs.existsSync(path.join(dir, 'dist/button/button_css.js'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'dist/button/button.css.js'))).toBe(false);
    }
    expect(read(tools.dir, 'dist/index.js')).toContain('from "./button/button_css.js"');
    // The RegExp keeps the request as written (no extension), renamed.
    expect(read(regexp.dir, 'dist/index.js')).toContain('from "./button/button_css"');
  });

  // The style modules' code differs with and without style injection while the loader
  // options do not: the cache digest has `injectStyles`.
  test('persistent cache: switching output.injectStyles (same config file) with a warm cache', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    const extract = { lib: esmOnly() };
    const inject = { lib: esmOnly(), output: { injectStyles: true } };
    for (const v of [extract, inject, extract, inject]) {
      fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true });
      const r = await run(BIN.rslib(), ['build'], dir, variant(v));
      expect(r.ok, r.log).toBe(true);
      expect(cssImports(read(dir, 'dist/button/button_css.js')).length > 0).toBe(v === extract);
      expect(fs.existsSync(path.join(dir, 'dist/button/button_css.css'))).toBe(v === extract);
    }
  });

  test('a style file in a symlinked directory under the root: output where the link puts it', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    fs.mkdirSync(path.join(dir, 'ext'));
    fs.writeFileSync(
      path.join(dir, 'ext/ext.css.ts'),
      `import { style } from '@vanilla-extract/css';
import { vars } from '../src/theme/theme.css';
export const ext = style({ color: vars.color.brand, margin: 3 });
`,
    );
    fs.symlinkSync(path.join(dir, 'ext'), path.join(dir, 'src/linked'), 'junction');
    fs.writeFileSync(
      path.join(dir, 'src/uses.css.ts'),
      `import { style } from '@vanilla-extract/css';
import { ext } from './linked/ext.css';
export const uses = style([ext, { margin: 5 }]);
`,
    );
    fs.appendFileSync(
      path.join(dir, 'src/index.ts'),
      "export { ext } from './linked/ext.css';\nexport { uses } from './uses.css';\n",
    );
    const r = await run(BIN.rslib(), ['build'], dir, variant({ lib: esmOnly() }));
    expect(r.ok, r.log).toBe(true);
    expect(list(path.join(dir, 'dist/linked'), '')).toEqual(['ext_css.css', 'ext_css.js']);
    expect(cssImports(read(dir, 'dist/linked/ext_css.js'))).toEqual(['../theme/theme_css.css', './ext_css.css']);
    expect(cssImports(read(dir, 'dist/uses_css.js'))).toEqual([
      './theme/theme_css.css',
      './linked/ext_css.css',
      './uses_css.css',
    ]);
    expect(read(dir, 'dist/linked/ext_css.css')).toMatch(/margin: 3px/);
  });

  // Module ids are hashes of module identifiers, which name the plugin's virtual CSS
  // modules; maps carry sources. Six checkouts of different names and lengths, same depth,
  // two with spaces, and a style file in a directory with a space: CommonJS comments name
  // the virtual CSS modules by their request, relative to the root.
  test('the output does not depend on the checkout path: six sibling checkouts, maps included', async () => {
    const base = path.dirname(makeFixture('rslib-bundleless', { packages: [] }));
    const dirs: string[] = [];
    for (const name of ['a', 'checkout-two', 'x9', 'a-much-longer-checkout-name', 'Jane Doe', 'two  spaces here']) {
      const parent = path.join(base, name);
      fs.mkdirSync(parent);
      const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES, parent });
      fs.mkdirSync(path.join(dir, 'src/with space'));
      fs.writeFileSync(
        path.join(dir, 'src/with space/spaced.css.ts'),
        `import { style } from '@vanilla-extract/css';\nexport const spaced = style({ color: 'olive' });\n`,
      );
      dirs.push(dir);
    }
    const v = variant({ output: { sourceMap: { js: 'source-map', css: true } } });
    const builds = await Promise.all(dirs.map((d) => run(BIN.rslib(), ['build'], d, v)));
    for (const b of builds) expect(b.ok, b.log).toBe(true);
    const snapshot = (d: string) =>
      Object.fromEntries(list(path.join(d, 'dist'), '').map((f) => [f, read(d, 'dist', f)]));
    const first = snapshot(dirs[0] as string);
    // Source maps for the style modules of both formats.
    for (const f of ['esm/button/button_css.js.map', 'cjs/button/button_css.cjs.map', 'esm/button/button_css.css.map'])
      expect(Object.keys(first)).toContain(f);
    expect(first['cjs/with space/spaced_css.cjs']).toContain(
      'CONCATENATED MODULE: ./src/with space/spaced.css.ts.vanilla.css\n',
    );
    for (const d of dirs.slice(1)) expect(snapshot(d)).toEqual(first);
    for (const [f, text] of Object.entries(first)) expect(text, f).not.toMatch(/key=|ve-int-|Jane Doe|spaces here/);
  });

  // The plugin's rules differ between bundle and bundleless builds; the cache digest says
  // which one a cache was written by (Rspack 2.3.4 panics restoring a cache with more rules).
  test('persistent cache: switching between bundle and bundleless (same config file) with a warm cache', async () => {
    const dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    const bundle = {
      lib: [{ format: 'esm', bundle: true, dts: false, source: { entry: { index: './src/index.ts' } } }],
    };
    for (const v of [{ lib: esmOnly() }, bundle, { lib: esmOnly() }, bundle]) {
      fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true });
      const r = await run(BIN.rslib(), ['build'], dir, variant(v));
      expect(r.log).not.toMatch(/panicked|index out of bounds/);
      expect(r.ok, r.log).toBe(true);
      expect(fs.existsSync(path.join(dir, 'dist/index.css'))).toBe(v === bundle);
      expect(fs.existsSync(path.join(dir, 'dist/button/button_css.css'))).toBe(v !== bundle);
    }
  });

  // Rslib turns on Rspack's persistent cache: a warm rebuild must give the same files, and an
  // edit of a module a theme depends on must reach the theme's CSS file only.
  test('persistent cache: a warm build gives the same output; an edit updates the defining file’s CSS', async () => {
    const { dir, r } = await buildLib({ lib: esmOnly() });
    expect(r.ok).toBe(true);
    const snapshot = () => Object.fromEntries(list(path.join(dir, 'dist'), '').map((f) => [f, read(dir, 'dist', f)]));
    const cold = snapshot();
    const warm = await run(BIN.rslib(), ['build'], dir, variant({ lib: esmOnly() }));
    expect(warm.ok).toBe(true);
    expect(snapshot()).toEqual(cold);
    expect(fs.existsSync(path.join(dir, 'node_modules/.cache'))).toBe(true);

    fs.writeFileSync(path.join(dir, 'src/theme/tokens.ts'), `export const brand = 'rgb(0, 128, 0)';\n`);
    const edited = await run(BIN.rslib(), ['build'], dir, variant({ lib: esmOnly() }));
    expect(edited.ok).toBe(true);
    const after = snapshot();
    expect(after['theme/theme_css.css']).toMatch(/: green;/);
    const changed = Object.keys(cold).filter((f) => cold[f] !== after[f]);
    expect(changed).toEqual(['theme/theme_css.css', 'theme/tokens.js']);
  });
});

// Every vanilla-extract integration compiles files matching `.css.(js|ts|…)`, in
// node_modules too. With `<name>.css.js` output, a consumer running one compiled the
// library again: a recipe failed ("Invalid export"), plain styles lost all their CSS
// without an error. `<name>_css.js` is outside their filters.
describe('consumers that run a vanilla-extract integration', () => {
  const libraries = {
    'a library with a recipe (rslib-bundleless)': async () => {
      const { dir, r } = await buildLib();
      return { dir, ok: r.ok, css: readAll(path.join(dir, 'dist/esm'), '.css') };
    },
    'a library of plain styles (rslib-bundleless-plain)': async () => {
      const dir = makeFixture('rslib-bundleless-plain', {
        packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
      });
      const r = await run(BIN.rslib(), ['build'], dir);
      if (!r.ok) console.log(r.log);
      return { dir, ok: r.ok, css: readAll(path.join(dir, 'dist'), '.css') };
    },
  };

  test.each(Object.keys(libraries))('%s: Rsbuild + this plugin, Vite + official, webpack + official', async (name) => {
    const libBuild = await libraries[name as keyof typeof libraries]();
    expect(libBuild.ok).toBe(true);
    const wanted = [...new Set(selectors(libBuild.css))];
    expect(wanted.length).toBeGreaterThanOrEqual(3);
    const consumer = makeFixture('rslib-bundleless-ve-consumer', {
      packages: FIXTURE_PACKAGES['rslib-bundleless-ve-consumer'],
      links: { 'node_modules/ui-kit': libBuild.dir },
      parent: path.dirname(libBuild.dir),
    });
    const builds = await Promise.all([
      run(BIN.rsbuild(), ['build'], consumer),
      run(path.join(installed('vite'), 'bin/vite.js'), ['build'], consumer),
      run(path.join(consumer, 'build-webpack.mjs'), [], consumer),
    ]);
    for (const [i, out] of ['dist-rsbuild', 'dist-vite', 'dist-webpack'].entries()) {
      const b = builds[i] as RunResult;
      expect(b.ok, `${out}:\n${b.log}`).toBe(true);
      expect(b.log, out).not.toMatch(/Invalid export|No template for dependency/);
      const css = readAll(path.join(consumer, out), '.css');
      const got = new Set(selectors(css));
      expect(
        wanted.filter((s) => !got.has(s)),
        `${out}: library rules missing`,
      ).toEqual([]);
      // The consumer's own style file went through its integration.
      expect(css, out).toMatch(/display:\s*grid/);
    }
  });
});

describe('watch mode (rslib build --watch)', () => {
  const DONE = /built in|build failed in/;
  const atomicEdit = (dir: string, rel: string, fn: (s: string) => string) => {
    const target = path.join(dir, rel);
    const next = fn(fs.readFileSync(target, 'utf8'));
    const tmp = path.join(dir, '.edits', `${path.basename(target)}.${process.pid}.tmp`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, next);
    fs.renameSync(tmp, target);
  };
  const step = async (
    proc: ManagedProcess,
    dir: string,
    rel: string,
    fn: (s: string) => string,
    check: () => boolean,
  ) => {
    const before = proc.count(DONE);
    atomicEdit(dir, rel, fn);
    const t = Date.now();
    while (Date.now() - t < 30_000) {
      if (proc.count(DONE) > before && check()) return true;
      await sleep(50);
    }
    return false;
  };

  let dir: string;
  let proc: ManagedProcess;

  beforeAll(async () => {
    dir = makeFixture('rslib-bundleless', { packages: LIB_PACKAGES });
    proc = startNode([BIN.rslib(), 'build', '--watch'], dir, variant({ lib: esmOnly() }));
  });
  afterAll(async () => {
    await proc?.stop();
  });

  test('initial build emits bundleless style modules and CSS', async () => {
    expect(await proc.waitFor(DONE, { count: 1, timeout: 60_000 }), proc.log).toBe(true);
    expect(fs.existsSync(path.join(dir, 'dist/theme/theme_css.css'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'dist/button/button_css.css'))).toBe(true);
    expect(cssImports(read(dir, 'dist/button/button_css.js'))).toEqual([
      '../theme/theme_css.css',
      '../shared_css.css',
      './button_css.css',
    ]);
    expect(read(dir, 'dist/theme/theme_css.css')).toMatch(/hotpink|rgb\(255,\s*105,\s*180\)|#ff69b4/);
    expect(read(dir, 'dist/button/button_css.css')).toMatch(/font-weight:\s*700/);
  });

  test('editing a style file updates only its CSS output', async () => {
    const ok = await step(
      proc,
      dir,
      'src/button/button.css.ts',
      (s) => s.replace('fontWeight: 700', 'fontWeight: 600'),
      () => /font-weight:\s*600/.test(read(dir, 'dist/button/button_css.css')),
    );
    expect(ok, proc.log.slice(-2000)).toBe(true);
    expect(proc.log).not.toMatch(/importModule|Module executor stopped/);
  });

  test('editing an imported plain ts dependency updates the defining scope CSS', async () => {
    const ok = await step(
      proc,
      dir,
      'src/theme/tokens.ts',
      (s) => s.replace('rgb(255, 105, 180)', 'rgb(0, 128, 0)'),
      () => /: green;|rgb\(0,\s*128,\s*0\)/.test(read(dir, 'dist/theme/theme_css.css')),
    );
    expect(ok, proc.log.slice(-2000)).toBe(true);
    expect(proc.log).not.toMatch(/importModule|Module executor stopped/);
  });
});

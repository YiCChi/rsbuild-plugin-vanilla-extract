// Rslib: a component library built with the plugin (bundle mode), then consumed by an
// Rsbuild app that does not use the plugin. Bundleless mode (milestone M3) is recorded
// as it behaves today.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';
import { closeBrowser, launchError, probe, serveStatic } from './helpers/browser';
import { BIN, cleanup, list, makeFixture, type RunResult, read, readAll, ruleOf, run } from './helpers/fixture';

afterAll(async () => {
  await closeBrowser();
  cleanup();
});

const LIB_PACKAGES = [
  '@rslib/core',
  'rsbuild-plugin-vanilla-extract',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
];

interface LibExports {
  themeClass: string;
  label: string;
  vars: { color: { brand: string }; space: { md: string } };
  button: ((o?: { size?: 'sm' | 'lg' }) => string) & { classNames: { base: string } };
}

describe('bundle mode', () => {
  let lib: string;
  let libBuild: RunResult;
  let app: string;
  let appBuild: RunResult;
  let m: LibExports;

  beforeAll(async () => {
    lib = makeFixture('rslib-lib', { packages: LIB_PACKAGES });
    libBuild = await run(BIN.rslib(), ['build'], lib);
    if (!libBuild.ok) return;
    m = (await import(/* webpackIgnore: true */ pathToFileURL(path.join(lib, 'dist/index.js')).href)) as LibExports;
    app = makeFixture('rslib-app', {
      packages: ['@rsbuild/core'],
      links: { 'node_modules/ve-ui': lib },
      parent: path.dirname(lib),
    });
    appBuild = await run(BIN.rsbuild(), ['build'], app);
    console.log(`[rslib] library build ${libBuild.seconds}s, consumer app build ${appBuild.seconds}s`);
  });

  test('builds; the JS exports real class names, the CSS holds their rules', () => {
    expect(libBuild.log).not.toMatch(/\berror\b/i);
    expect(libBuild.ok).toBe(true);
    expect(list(path.join(lib, 'dist'), '')).toEqual(['index.css', 'index.js']);

    // The package's dependencies stay external (Rslib autoExternal); no style code remains.
    const js = read(lib, 'dist/index.js');
    expect(js).toMatch(/from ["']@vanilla-extract\/recipes\/createRuntimeFn["']/);
    expect(js).not.toMatch(/@vanilla-extract\/css|setFileScope/);

    // Production: short identifiers (the same hashes as the official plugins).
    for (const cls of [m.themeClass, m.label, m.button.classNames.base]) expect(cls).toMatch(/^_?[a-z0-9]+$/);
    expect(m.vars.color.brand).toMatch(/^var\(--[\w-]+\)$/);

    const css = read(lib, 'dist/index.css');
    const brand = m.vars.color.brand.slice(4, -1);
    const [base, lg] = m.button({ size: 'lg' }).split(' ') as [string, string];
    expect(ruleOf(css, m.themeClass)).toContain(`${brand}:#ff69b4`);
    expect(css).toContain(`.${m.themeClass} * {`);
    expect(ruleOf(css, base)).toContain(`color:var(${brand})`);
    expect(ruleOf(css, lg)).toBe('font-size:20px;');
    expect(ruleOf(css, m.label)).toContain('font-weight:700');
  });

  test('a consumer Rsbuild app without the plugin gets the classes and the CSS', () => {
    expect(appBuild.ok).toBe(true);
    const appJs = readAll(path.join(app, 'dist'), '.js');
    const appCss = readAll(path.join(app, 'dist'), '.css');
    const [base, lg] = m.button({ size: 'lg' }).split(' ') as [string, string];
    for (const cls of [m.themeClass, m.label, base, lg]) {
      expect(appJs).toContain(JSON.stringify(cls));
      expect(ruleOf(appCss, cls)).toBeTruthy();
    }
    // The library CSS is imported by the app (`import 've-ui/index.css'`) and linked.
    expect(read(app, 'dist/index.html')).toMatch(/<link href="[^"]+\.css" rel="stylesheet">/);
  });

  test.skipIf(Boolean(launchError))('the consumer app renders with the library styles', async () => {
    const server = await serveStatic(path.join(app, 'dist'));
    try {
      const { errors, elements } = await probe(`${server.url}/`, 'button', {
        button: ['color', 'font-size', 'padding-top', 'border-top-left-radius'],
        'button span': ['font-weight'],
      });
      expect(errors).toEqual([]);
      expect(elements.button?.style).toEqual({
        color: 'rgb(255, 105, 180)',
        'font-size': '20px',
        'padding-top': '12px',
        'border-top-left-radius': '4px',
      });
      expect(elements['button span']?.style).toEqual({ 'font-weight': '700' });
    } finally {
      await server.close();
    }
  });
});

test('target node (Rslib’s default): class names and no CSS, as for any CSS under Rsbuild', async () => {
  const dir = makeFixture('rslib-lib', { packages: LIB_PACKAGES });
  const r = await run(BIN.rslib(), ['build'], dir, { RSLIB_TARGET: 'node' });
  expect(r.ok).toBe(true);
  expect(list(path.join(dir, 'dist'), '')).toEqual(['index.js']);
  expect(read(dir, 'dist/index.js')).toMatch(/var themeClass = "\w+"/);
});

// Rslib enables Rspack's persistent cache, whose version (Rsbuild's) does not include the
// target. Switching the target through an environment variable keeps the config file, and
// Rspack 2.3.4 panicked restoring the node build's cache into the web build ("index out of
// bounds", the plugin's rules differ per target) until the plugin put the target into
// the cache digest. docs/upstream/rspack-cache-rule-count-panic.md has the Rspack repro.
test('persistent cache: target node, then web, then node again (warm cache each time)', async () => {
  const dir = makeFixture('rslib-lib', { packages: LIB_PACKAGES });
  for (const target of ['node', 'web', 'node', 'web']) {
    const r = await run(BIN.rslib(), ['build'], dir, { RSLIB_TARGET: target });
    if (!r.ok) console.log(r.log);
    expect(r.ok).toBe(true);
    expect(r.log).not.toMatch(/panicked|index out of bounds/);
    expect(fs.existsSync(path.join(dir, 'dist/index.css'))).toBe(target === 'web');
  }
  expect(fs.existsSync(path.join(dir, 'node_modules/.cache'))).toBe(true);
});

// Milestone M3 is the target there: one `.css.js` plus one CSS file per style file, as
// @vanilla-extract/rollup-plugin outputs. This test records what Rslib does today.
test('bundleless mode today: builds; a .css.js per style file, CSS in <file>.css.css, one extra chunk', async () => {
  const dir = makeFixture('rslib-lib', { packages: LIB_PACKAGES });
  fs.writeFileSync(
    path.join(dir, 'rslib.config.mjs'),
    `import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false }],
  source: { entry: { index: ['./src/**'] } },
  output: { target: 'web', minify: false },
  plugins: [pluginVanillaExtract()],
});
`,
  );
  const r = await run(BIN.rslib(), ['build'], dir);
  expect(r.ok).toBe(true);
  const files = list(path.join(dir, 'dist'), '');
  console.log(`[rslib bundleless] ${files.join(', ')}`);
  expect(files).toEqual(
    expect.arrayContaining(['index.js', 'button.css.js', 'theme.css.js', 'button.css.css', 'theme.css.css']),
  );
  expect(read(dir, 'dist/button.css.js')).toMatch(/defaultClassName":"\w+"/);
  expect(read(dir, 'dist/button.css.js')).toContain('import "./button.css.css";');
  expect(read(dir, 'dist/theme.css.js')).toMatch(/var themeClass = "\w+"/);
  // The theme scope's CSS, imported by both style files, goes through an extra chunk
  // with a generated name (e.g. `j.js`, importing ./theme.css.css), not theme.css.js.
  const chunks = files.filter((f) => f.endsWith('.js') && !['index.js', 'button.css.js', 'theme.css.js'].includes(f));
  expect(chunks).toHaveLength(1);
  expect(read(dir, 'dist', chunks[0] as string)).toContain('import "./theme.css.css";');
  expect(read(dir, 'dist/theme.css.css')).toMatch(/--\w+: #ff69b4/);
});

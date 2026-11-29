// Rslib bundleless output (design §6.1) against the official plugin, for upstream's `themed`
// fixture, the input of @vanilla-extract/rollup-plugin's own library tests
// (preserveModules). The fixture's style files are built as a bundleless library with
// Rslib and this plugin, and compared, in production, with what the same files give with
// @vanilla-extract/webpack-plugin and with this plugin in bundle mode (Rsbuild apps):
// - exported values of every style file (class names, theme contracts), read in Node;
// - the CSS before Lightning CSS and minification (the `-raw` builds), as a multiset of
//   top-level nodes: each node once, in the official order within every file;
// - a plain Rsbuild app (no vanilla-extract plugin) consuming the library: the same DOM,
//   computed colors and screenshot as the official app.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';
import { type Browser, chromium } from 'playwright';

import { diffPng, launch, openPage, type PageResult } from './helpers/browser';
import { normalizeCss, topLevelNodes } from './helpers/css';
import {
  build,
  childEnv,
  FIXTURES,
  fixtureDir,
  installed,
  linkedCss,
  type Output,
  PROBE_RUNTIME,
  pool,
  prepare,
  styleFiles,
} from './helpers/project';

const launchError: Error | undefined = await chromium.launch().then(
  (b) => b.close().then(() => undefined),
  (e: Error) => e,
);
if (launchError && process.env.CI) throw launchError;

const spec = FIXTURES.find((f) => f.name === 'themed');
if (!spec) throw new Error('no themed fixture');

const LIB_OUT = 'out/rslib';

// Lightning CSS and minification off, as in the `-raw` builds: the CSS as the plugin hands it over.
const rslibConfig = (root: string) => `import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false }],
  // The fixture's index.ts imports ../test-nodes.json: the library root is the fixture.
  source: { entry: { index: [${JSON.stringify(`./${root}/src/**`)}, ${JSON.stringify(`./${root}/test-nodes.json`)}] } },
  output: { target: 'web', minify: false, distPath: { root: ${JSON.stringify(LIB_OUT)} } },
  tools: { lightningcssLoader: false },
  performance: { buildCache: false },
  plugins: [pluginVanillaExtract()],
});
`;

// The fixture's page, rendering from the library: `src/index.js` of the output is the
// fixture's `src/index.ts`, which renders on import.
const consumerConfig = `import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  mode: 'production',
  performance: { printFileSize: false },
  source: { entry: { index: './__conformance__/consumer.js' } },
  output: { distPath: { root: 'out/consumer' } },
});
`;

function run(bin: string, args: string[], cwd: string): Promise<{ ok: boolean; log: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [bin, ...args], { cwd, env: childEnv() });
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ ok: code === 0, log }));
  });
}

/** What each style module of the library exports, serialized like the probe pages do, in Node (CSS imports stubbed). */
function libraryExports(dir: string, files: string[], toOutput: (f: string) => string): Promise<unknown> {
  const hooks = `export async function load(url, context, next) {
  if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
  return next(url, context);
}`;
  const imports = files
    .map((f, i) => `const m${i} = await import(${JSON.stringify(pathToFileURL(path.join(dir, toOutput(f))).href)});`)
    .join('\n');
  const script = `import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(${JSON.stringify(hooks)}));
${imports}
${PROBE_RUNTIME}
const modules = {\n${files.map((f, i) => `  ${JSON.stringify(f)}: m${i},`).join('\n')}\n};
process.stdout.write(JSON.stringify(ser(modules, new Set())));`;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, env: childEnv() });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      err += d;
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
  });
}

const nodes = async (css: string) => topLevelNodes(await normalizeCss(css));

describe.skipIf(Boolean(launchError))('Rslib bundleless library (themed)', () => {
  let dir: string;
  let browser: Browser;
  let files: string[];
  let root: string;
  let lib: { ok: boolean; log: string };
  let consumer: { ok: boolean; log: string };
  const builds: Record<string, Output> = {};
  const pages: Record<string, PageResult> = {};

  // `fixtures/themed/src/styles.css.ts` -> `out/rslib/src/styles_css.js` (Rslib mirrors the fixture).
  const toOutput = (f: string) => `${LIB_OUT}/${path.posix.relative(root, f).replace(/\.css\.ts$/, '_css.js')}`;

  beforeAll(async () => {
    const start = Date.now();
    dir = prepare(spec);
    fs.mkdirSync(path.join(dir, 'node_modules/@rslib'), { recursive: true });
    fs.symlinkSync(installed('@rslib/core'), path.join(dir, 'node_modules/@rslib/core'), 'junction');
    root = fixtureDir(spec);
    files = styleFiles(dir, spec);
    fs.writeFileSync(path.join(dir, 'rslib.bundleless.mjs'), rslibConfig(root));
    fs.writeFileSync(path.join(dir, 'rsbuild.consumer.mjs'), consumerConfig);
    fs.writeFileSync(path.join(dir, '__conformance__/consumer.js'), `import '../${LIB_OUT}/src/index.js';\n`);
    const variants = ['official', 'ours', 'official-raw', 'ours-raw'] as const;
    const results = await pool(4, [
      ...variants.map((v) => () => build(dir, v, 'production')),
      () => run(path.join(installed('@rslib/core'), 'bin/rslib.js'), ['build', '-c', 'rslib.bundleless.mjs'], dir),
    ]);
    variants.forEach((v, i) => {
      builds[v] = results[i] as Output;
    });
    lib = results[4] as { ok: boolean; log: string };
    consumer = lib.ok
      ? await run(path.join(installed('@rsbuild/core'), 'bin/rsbuild.js'), ['build', '-c', 'rsbuild.consumer.mjs'], dir)
      : lib;
    browser = await launch();
    const shots = ['desktop'] as const;
    pages.official = await openPage(browser, (builds.official as Output).web, { shots: [...shots] });
    pages.officialProbe = await openPage(browser, (builds.official as Output).probe, { probe: true });
    pages.oursProbe = await openPage(browser, (builds.ours as Output).probe, { probe: true });
    if (consumer.ok) pages.consumer = await openPage(browser, path.join(dir, 'out/consumer'), { shots: [...shots] });
    console.log(`[conformance] bundleless (themed): ${((Date.now() - start) / 1000).toFixed(1)} s`);
  });

  afterAll(async () => {
    await browser?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  test('builds: the library (one <name>_css.js and one <name>_css.css per style file), the apps, the consumer', () => {
    for (const [v, b] of Object.entries(builds)) expect(b.ok, `${v}:\n${b.log}`).toBe(true);
    expect(lib.ok, lib.log).toBe(true);
    expect(consumer.ok, consumer.log).toBe(true);
    const emitted = fs.readdirSync(path.join(dir, LIB_OUT, 'src')).sort();
    expect(emitted).toEqual([
      'index.js',
      'shared_css.css',
      'shared_css.js',
      'styles_css.css',
      'styles_css.js',
      'themes_css.css',
      'themes_css.js',
    ]);
  });

  test('production exports of every style file equal the official plugin’s and the bundle-mode build’s', async () => {
    const official = pages.officialProbe?.exports;
    expect(official).toBeTruthy();
    expect(pages.oursProbe?.exports).toEqual(official);
    expect(await libraryExports(dir, files, toOutput)).toEqual(official);
  });

  test('the CSS equals the official plugin’s: each top-level node once, in the official order within each file', async () => {
    const official = await nodes(linkedCss((builds['official-raw'] as Output).web));
    const ours = await nodes(linkedCss((builds['ours-raw'] as Output).web));
    expect(ours).toEqual(official);
    const out = path.join(dir, LIB_OUT, 'src');
    const perFile = await Promise.all(
      fs
        .readdirSync(out)
        .filter((f) => f.endsWith('.css'))
        .map(async (f) => ({ f, nodes: await nodes(fs.readFileSync(path.join(out, f), 'utf8')) })),
    );
    expect(perFile.flatMap((p) => p.nodes).sort()).toEqual([...official].sort());
    for (const { f, nodes: n } of perFile) {
      const at = n.map((node) => official.indexOf(node));
      expect(at, f).toEqual([...at].sort((a, b) => a - b));
    }
  });

  test('a plain Rsbuild app consuming the library renders like the official app', () => {
    const official = pages.official as PageResult;
    const page = pages.consumer as PageResult;
    expect(page.errors).toEqual([]);
    expect(page.missing).toEqual([]);
    expect(page.body).toBe(official.body);
    expect(page.colors).toEqual(official.colors);
    expect(page.cssRules).toBe(official.cssRules);
    const diff = diffPng(official.screenshots.desktop as Buffer, page.screenshots.desktop as Buffer);
    expect(diff.sameSize).toBe(true);
    expect(diff.pixels).toBe(0);
  });
});

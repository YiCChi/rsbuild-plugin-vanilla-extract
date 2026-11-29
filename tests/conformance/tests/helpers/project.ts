// Builds a fixture with Rsbuild twice: once with this repository's plugin ("ours") and
// once with @vanilla-extract/webpack-plugin registered through `tools.rspack.plugins`
// as Rsbuild's CSS-in-JS guide describes ("official").
//
// Each fixture is copied to a fresh temp directory outside the workspace, in the
// layout upstream builds it in, so that file scopes hash the same inputs
// (`packageName + path relative to the root`):
// - `upstream/fixtures/<name>` (upstream's e2e fixtures): the root is the repository
//   root, package name `vanilla-extract`, as webpack's default `context` (cwd) is there;
// - `upstream/tests/compiler/fixtures/<name>`: the root is `tests/compiler`, package
//   name `@vanilla-extract-private/tests` (`createCompiler({ root: __dirname })`);
// - `supplemental/<name>`: this repository's own fixtures for what upstream's do not
//   exercise, root package `conformance-supplemental`.
// In every case the fixture sits at `fixtures/<name>/` below the temp root. Both plugins
// build in that same directory, so production output compares as it is, and the hashes
// are those of upstream's snapshots.
//
// A build has two environments:
// - `web`: the fixture's own entry, or a generated page rendering one element per
//   exported class (fixtures without a page);
// - `probe`: a generated entry that imports every style file of the fixture and puts
//   their exports on `window`, so the test reads the values the runtime JS really
//   exports. A separate environment (its own compiler and output), so it cannot
//   change what `web` emits.
// A raw build (`ours-raw`, `official-raw`) is the `web` environment again without
// Lightning CSS and without minification: the CSS as the plugin hands it to Rsbuild,
// before anything deduplicates or rewrites it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The long, real path of the temp directory. GitHub's Windows runners report an 8.3 TEMP
// (C:\Users\RUNNER~1\...): the same directory in two spellings does not compare equal.
const TMP = fs.realpathSync.native(os.tmpdir());

export const CONFORMANCE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const UPSTREAM_DIR = path.join(CONFORMANCE_DIR, 'upstream');

export type Plugin = 'ours' | 'official';
export type Mode = 'production' | 'development';
export const PLUGINS: readonly Plugin[] = ['ours', 'official'];
export const MODES: readonly Mode[] = ['production', 'development'];

export type Family = 'e2e' | 'compiler' | 'supplemental';

export interface FixtureSpec {
  /** `features`, `compiler/class-composition`, `supplemental/api`, plus a `+variant` suffix. */
  name: string;
  family: Family;
  /** Fixture directory, relative to this package. */
  source: string;
  /** Package name of the project root (see above). */
  rootName: string;
  /** Entry of the `web` environment relative to the fixture; none: a generated page. */
  entry?: string;
  /** Workspace links upstream gets from pnpm: [link path, target], relative to the fixture. */
  links?: Array<[string, string]>;
  /** Directories of the fixture copied to `<fixture>/node_modules/<name>`: name -> directory. */
  packages?: Record<string, string>;
  /** Style files (relative to the fixture) the generated entries leave out. */
  exclude?: string[];
  /** Rsbuild config both plugins' builds share (an expression), merged first. */
  shared?: string;
  /** Rsbuild config only the official plugin's builds get (what Rsbuild's guide says it needs). */
  officialOnly?: string;
  /** Options of both plugins (an expression), e.g. a custom `identifiers` function. */
  pluginOptions?: string;
  /** Root-relative URLs the fixture's CSS writes itself (not emitted files). */
  publicUrls?: string[];
}

const e2e = (name: string, extra: Partial<FixtureSpec> = {}): FixtureSpec => ({
  name,
  family: 'e2e',
  source: `upstream/fixtures/${name}`,
  rootName: 'vanilla-extract',
  entry: 'src/index.ts',
  ...extra,
});
const compiler = (name: string, extra: Partial<FixtureSpec> = {}): FixtureSpec => ({
  name: `compiler/${name}`,
  family: 'compiler',
  source: `upstream/tests/compiler/fixtures/${name}`,
  rootName: '@vanilla-extract-private/tests',
  ...extra,
});
const supplemental = (name: string, extra: Partial<FixtureSpec> = {}): FixtureSpec => ({
  name: `supplemental/${name}`,
  family: 'supplemental',
  source: `supplemental/${name}`,
  rootName: 'conformance-supplemental',
  entry: 'src/index.ts',
  ...extra,
});

// What Rsbuild's guide adds for @vanilla-extract/webpack-plugin when a style file imports
// an asset: the URL is already final, css-loader must not resolve it again.
const GUIDE_ASSETS = '{ tools: { cssLoader: { url: false } } }';
const NO_INLINE = '{ output: { dataUriLimit: 0 } }';

export const FIXTURES: FixtureSpec[] = [
  e2e('features'),
  e2e('layers'),
  e2e('low-level'),
  e2e('recipes'),
  e2e('sprinkles'),
  e2e('template-string-paths'),
  e2e('themed'),
  e2e('thirdparty', {
    links: [
      ['node_modules/@fixtures/thirdparty-dep', 'thirdparty-dep'],
      ['thirdparty-dep/node_modules/@fixtures/thirdparty-dep-dep', 'thirdparty-dep/thirdparty-dep-dep'],
    ],
  }),
  e2e('unused-modules'),
  compiler('assets-inline-limit'),
  // Assets emitted as files (upstream: `assetsInlineLimit: 0`, compiler.test.ts:590). The
  // official plugin needs the guide's `tools.cssLoader.url: false` for that ...
  compiler('assets-inline-limit', {
    name: 'compiler/assets-inline-limit+no-inline',
    shared: NO_INLINE,
    officialOnly: GUIDE_ASSETS,
  }),
  // ... and fails without it (OFFICIAL_FAILS); ours needs nothing.
  compiler('assets-inline-limit', { name: 'compiler/assets-inline-limit+no-inline-no-guide', shared: NO_INLINE }),
  compiler('class-composition'),
  compiler('empty-recipe-css'),
  compiler('importer-tree'),
  compiler('no-css-output'),
  compiler('recipes'),
  compiler('selectors'),
  // `import { box } from 'main.css'` resolves through the fixture's tsconfig `baseUrl`
  // (upstream: vite-tsconfig-paths; Rsbuild reads tsconfig paths itself).
  compiler('tsconfig-paths', {
    entry: 'src/main.tsx',
    shared: "{ source: { tsconfigPath: './fixtures/tsconfig-paths/tsconfig.json' } }",
  }),
  compiler('unused-compositions'),
  // `alias.css.ts` with Rsbuild's `resolve.alias` for upstream's `viteResolve.alias`, and
  // `image.css.ts`. `plugin.css.ts` imports a virtual module a Vite plugin serves: left out.
  // `imageStyle2` writes a root-relative `url('/fixtures/vite-config/test.jpg')` itself: a
  // public URL, which css-loader is told to leave alone (as any stylesheet would need).
  compiler('vite-config', {
    exclude: ['plugin.css.ts'],
    shared:
      "{ resolve: { alias: { '@util': './fixtures/vite-config/util' } }, tools: { cssLoader: { url: { filter: (url) => !url.startsWith('/') } } } }",
    officialOnly: GUIDE_ASSETS,
    publicUrls: ['/fixtures/vite-config/test.jpg'],
  }),
  supplemental('api'),
  supplemental('api', {
    name: 'supplemental/api+identifiers-fn',
    pluginOptions:
      "{ identifiers: ({ hash, debugId }) => 'x' + hash + (debugId ? '-' + debugId.replace(/[^\\w-]/g, '_') : '') }",
  }),
  supplemental('cjs'),
  supplemental('packages', {
    packages: {
      'precompiled-lib': 'packages/precompiled-lib',
      'side-effect-free-lib': 'packages/side-effect-free-lib',
    },
    exclude: ['packages/precompiled-lib/button.css.js', 'packages/side-effect-free-lib/global.css.js'],
  }),
  supplemental('assets', { officialOnly: GUIDE_ASSETS, shared: NO_INLINE }),
];

/** Where a fixture sits below the temp root. */
export const fixtureDir = (spec: FixtureSpec): string => `fixtures/${path.basename(spec.source)}`;

/** Real directory of a package installed for this package. */
export function installed(name: string): string {
  return fs.realpathSync(path.join(CONFORMANCE_DIR, 'node_modules', name));
}

export const PLUGIN_DIR: string = installed('rsbuild-plugin-vanilla-extract');
const RSBUILD_BIN = path.join(installed('@rsbuild/core'), 'bin/rsbuild.js');

// What upstream's fixtures depend on (the workspace versions there, the npm releases here).
const LINKED = [
  '@rsbuild/core',
  '@vanilla-extract/css',
  '@vanilla-extract/dynamic',
  '@vanilla-extract/recipes',
  '@vanilla-extract/sprinkles',
  '@vanilla-extract/webpack-plugin',
  'rsbuild-plugin-vanilla-extract',
];

export const STYLE_FILE = /\.css\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

/**
 * Style files of a fixture, relative to the project root (`fixtures/<name>/...`), sorted:
 * the ones the generated entries import, or with `all`, every one the fixture holds,
 * including the packages copied to its `node_modules` (for the file scope hashes).
 */
export function styleFiles(root: string, spec: FixtureSpec, { all = false } = {}): string[] {
  const dir = path.join(root, fixtureDir(spec));
  const excluded = new Set((all ? [] : (spec.exclude ?? [])).map((f) => `${fixtureDir(spec)}/${f}`));
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && STYLE_FILE.test(e.name))
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter((rel) => (all || !rel.split('/').includes('node_modules')) && !excluded.has(rel))
    .sort();
}

// Serializes what each style file exports: strings, plain data, and for functions
// (recipes, sprinkles, map/normalize helpers) their own properties and the result
// of calling them without arguments. Runs in the browser.
export const PROBE_RUNTIME = `
const ser = (v, seen) => {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v === undefined) return { $undefined: true };
  if (typeof v === 'function') {
    let call;
    try { call = ser(v(), seen); } catch (e) { call = { $throws: String(e && e.message) }; }
    const props = {};
    for (const k of Object.keys(v).sort()) props[k] = ser(v[k], seen);
    return { $function: { call, props } };
  }
  if (v instanceof Set) return { $set: [...v].map((x) => ser(x, seen)) };
  if (typeof v !== 'object') return { $other: String(v) };
  if (seen.has(v)) return { $circular: true };
  seen.add(v);
  const out = Array.isArray(v) ? v.map((x) => ser(x, seen)) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, ser(v[k], seen)]));
  seen.delete(v);
  return out;
};
`;

const importAll = (files: string[]) => ({
  imports: files.map((f, i) => `import * as m${i} from ${JSON.stringify(`../${f}`)};`).join('\n'),
  table: `const modules = {\n${files.map((f, i) => `  ${JSON.stringify(f)}: m${i},`).join('\n')}\n};`,
});

function probeSource(files: string[]): string {
  const { imports, table } = importAll(files);
  return `${imports}
${PROBE_RUNTIME}
${table}
window.__VE_EXPORTS__ = JSON.stringify(ser(modules, new Set()));
`;
}

// For fixtures without a page: one element per exported class list (strings, values of
// plain objects, a recipe's default classes), labelled with file and export.
function renderSource(files: string[]): string {
  const { imports, table } = importAll(files);
  return `${imports}
${table}
const classLists = (v) => {
  if (typeof v === 'string') return v.startsWith('var(') ? [] : [v];
  if (typeof v === 'function') return v.classNames ? [v()] : [];
  if (v && typeof v === 'object') return Object.values(v).flatMap((x) => (typeof x === 'string' ? classLists(x) : []));
  return [];
};
for (const [file, ns] of Object.entries(modules)) {
  for (const name of Object.keys(ns).sort()) {
    for (const cls of classLists(ns[name])) {
      const el = document.createElement('div');
      el.className = cls;
      el.textContent = file + ' ' + name;
      document.body.append(el);
    }
  }
}
`;
}

/**
 * What a build compiles: the fixture with one of the two plugins (`-raw`: without
 * Lightning CSS and minification, `web` only), or upstream's CSS snapshot for the fixture
 * as a plain stylesheet (no vanilla-extract plugin), to put it through the same Rsbuild
 * CSS pipeline as the fixture's CSS before comparing.
 */
export type Variant = Plugin | 'ours-raw' | 'official-raw' | 'snapshot';
export const VARIANTS: readonly Variant[] = ['ours', 'official', 'ours-raw', 'official-raw'];

const outDir = (variant: Variant, mode: Mode) => `out/${variant}-${mode}`;
const configFile = (variant: Variant, mode: Mode) => `rsbuild.${variant}.${mode}.mjs`;

/** Upstream's CSS snapshot of an e2e fixture (webpack + mini-css-extract), if it has one. */
export function snapshotFile(spec: FixtureSpec, mode: Mode): string | undefined {
  if (spec.family !== 'e2e') return undefined;
  const file = path.join(
    UPSTREAM_DIR,
    `tests/e2e/${spec.name}.playwright.ts-snapshots/${spec.name}-mini-css-extract--${mode}.css`,
  );
  return fs.existsSync(file) ? file : undefined;
}

const RAW = '{ tools: { lightningcssLoader: false }, output: { minify: false } }';

function configSource(spec: FixtureSpec, variant: Variant, mode: Mode): string {
  const out = outDir(variant, mode);
  if (variant === 'snapshot') {
    return `import { defineConfig } from '@rsbuild/core';

export default defineConfig({
  mode: ${JSON.stringify(mode)},
  performance: { printFileSize: false },
  source: { entry: { index: ${JSON.stringify(`./__conformance__/snapshot-${mode}.ts`)} } },
  output: { distPath: { root: ${JSON.stringify(out)} } },
});
`;
  }
  const plugin: Plugin = variant.startsWith('ours') ? 'ours' : 'official';
  const raw = variant.endsWith('-raw');
  const entry = spec.entry ? `./${fixtureDir(spec)}/${spec.entry}` : './__conformance__/render.ts';
  const options = spec.pluginOptions ?? '';
  // `tools.rspack.plugins` per environment: one plugin instance per compiler, as the
  // guide's config gives a single-environment project.
  const official = (indent: string) =>
    plugin === 'official' ? `\n${indent}tools: { rspack: { plugins: [new VanillaExtractPlugin(${options})] } },` : '';
  const layers = [spec.shared ?? '{}', plugin === 'official' ? (spec.officialOnly ?? '{}') : '{}', raw ? RAW : '{}'];
  const probe = raw
    ? ''
    : `
    probe: {
      source: { entry: { index: './__conformance__/probe.ts' } },
      output: { distPath: { root: ${JSON.stringify(`${out}/probe`)} } },${official('      ')}
    },`;
  return `import { defineConfig, mergeRsbuildConfig } from '@rsbuild/core';
${
  plugin === 'ours'
    ? "import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';"
    : "import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';"
}

export default defineConfig(mergeRsbuildConfig(${layers.join(', ')}, {
  mode: ${JSON.stringify(mode)},
  performance: { printFileSize: false },${plugin === 'ours' ? `\n  plugins: [pluginVanillaExtract(${options})],` : ''}
  environments: {
    web: {
      source: { entry: { index: ${JSON.stringify(entry)} } },
      output: { distPath: { root: ${JSON.stringify(`${out}/web`)} } },${official('      ')}
    },${probe}
  },
}));
`;
}

const prepared: string[] = [];

function removePrepared(): void {
  for (const dir of prepared.splice(0))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// The test files remove their fixtures in afterAll. This covers the runs that never get
// there: an interrupted run, or a beforeAll that timed out (afterAll then has no result
// listing the directories).
process.once('exit', removePrepared);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    removePrepared();
    process.kill(process.pid, signal);
  });
}

/** Copy of a fixture in a fresh temp directory, ready to build with either plugin. */
export function prepare(spec: FixtureSpec): string {
  const dir = fs.mkdtempSync(path.join(TMP, `ve-conformance-${spec.name.replace(/[/+]/g, '-')}-`));
  prepared.push(dir);
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: spec.rootName, private: true, type: 'module' }, null, 2),
    );
    const at = path.join(dir, fixtureDir(spec));
    fs.cpSync(path.join(CONFORMANCE_DIR, spec.source), at, { recursive: true });
    for (const name of LINKED) link(path.join(dir, 'node_modules', name), installed(name));
    for (const [from, target] of spec.links ?? []) link(path.join(at, from), path.join(at, target));
    for (const [name, from] of Object.entries(spec.packages ?? {}))
      fs.cpSync(path.join(at, from), path.join(at, 'node_modules', name), { recursive: true });
    const harness = path.join(dir, '__conformance__');
    fs.mkdirSync(harness, { recursive: true });
    const files = styleFiles(dir, spec);
    fs.writeFileSync(path.join(harness, 'probe.ts'), probeSource(files));
    if (!spec.entry) fs.writeFileSync(path.join(harness, 'render.ts'), renderSource(files));
    for (const mode of MODES) {
      for (const variant of VARIANTS)
        fs.writeFileSync(path.join(dir, configFile(variant, mode)), configSource(spec, variant, mode));
      const snapshot = snapshotFile(spec, mode);
      if (!snapshot) continue;
      fs.copyFileSync(snapshot, path.join(harness, `upstream-${mode}.css`));
      fs.writeFileSync(path.join(harness, `snapshot-${mode}.ts`), `import './upstream-${mode}.css';\n`);
      fs.writeFileSync(path.join(dir, configFile('snapshot', mode)), configSource(spec, 'snapshot', mode));
    }
    return dir;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    throw err;
  }
}

function link(at: string, target: string): void {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
}

// pnpm runs scripts with NODE_PATH pointing at its virtual store and Rstest sets
// NODE_ENV=test (Rsbuild would take it as the mode); both hide what a user's project
// sees. Child processes get neither.
export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_ENV;
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

export interface Output {
  variant: Variant;
  mode: Mode;
  /** Absolute paths of the two environments' output directories (`snapshot`: both the output). */
  web: string;
  probe: string;
  ok: boolean;
  log: string;
  ms: number;
}

/** `rsbuild build` of one variant of a fixture in one mode, in a child process. */
export function build(dir: string, variant: Variant, mode: Mode): Promise<Output> {
  const out = path.join(dir, outDir(variant, mode));
  fs.rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [RSBUILD_BIN, 'build', '-c', configFile(variant, mode)], {
      cwd: dir,
      env: childEnv(),
    });
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) =>
      resolve({
        variant,
        mode,
        web: variant === 'snapshot' ? out : path.join(out, 'web'),
        probe: variant === 'snapshot' ? out : path.join(out, 'probe'),
        ok: code === 0,
        log,
        ms: Date.now() - start,
      }),
    );
  });
}

/** Runs `tasks` with at most `limit` of them in flight. */
export async function pool<T>(limit: number, tasks: Array<() => Promise<T>>): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await (tasks[i] as () => Promise<T>)();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

/** Paths (relative to the output) of the stylesheets `index.html` links, in document order. */
export function linkedCssFiles(webDir: string): string[] {
  const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  return [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)].map((m) =>
    (/\bhref="([^"]+)"/.exec(m[0])?.[1] ?? '').replace(/^\//, ''),
  );
}

/** The stylesheets `index.html` of a web output links, in document order, concatenated. */
export function linkedCss(webDir: string): string {
  return linkedCssFiles(webDir)
    .map((h) => fs.readFileSync(path.join(webDir, h), 'utf8'))
    .join('\n');
}

/** Every emitted JS file of an output, by path relative to it, sorted. */
export function emittedJs(webDir: string): Array<[string, string]> {
  return fs
    .readdirSync(webDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .map((e) => path.relative(webDir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort()
    .map((rel) => [rel, fs.readFileSync(path.join(webDir, rel), 'utf8')]);
}

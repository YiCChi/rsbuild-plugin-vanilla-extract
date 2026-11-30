// Benchmark rsbuild-plugin-vanilla-extract against @vanilla-extract/webpack-plugin
// on a synthetic project of configurable scale (default: 300 component .css.ts files
// using themes, sprinkles, recipes, compositions, global styles, and keyframes).
//
// Usage:
//   pnpm bench
//   node scripts/bench.mjs --files 300 --runs 3 --watch-edits 3 --only both
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFORMANCE_NM = path.join(ROOT, 'tests/conformance/node_modules');
const PLUGIN_DIR = path.join(ROOT, 'packages/rsbuild-plugin-vanilla-extract');

function parseArgs(argv) {
  const opts = {
    files: 300,
    runs: 3,
    watchEdits: 3,
    only: 'both',
    rslib: true,
    keep: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--files') opts.files = Number(argv[++i]);
    else if (a === '--runs') opts.runs = Number(argv[++i]);
    else if (a === '--watch-edits') opts.watchEdits = Number(argv[++i]);
    else if (a === '--only') opts.only = argv[++i];
    else if (a === '--no-rslib') opts.rslib = false;
    else if (a === '--keep') opts.keep = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') {
      console.log(
        'usage: node scripts/bench.mjs [--files N] [--runs N] [--watch-edits N] [--only both|ours|official] [--no-rslib] [--keep] [--json]',
      );
      process.exit(0);
    } else {
      console.error(`unknown option: ${a}`);
      process.exit(2);
    }
  }
  if (!Number.isInteger(opts.files) || opts.files < 1) throw new Error('--files must be a positive integer');
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new Error('--runs must be a positive integer');
  if (!Number.isInteger(opts.watchEdits) || opts.watchEdits < 1)
    throw new Error('--watch-edits must be a positive integer');
  if (!['both', 'ours', 'official'].includes(opts.only)) throw new Error('--only must be both, ours, or official');
  return opts;
}

function installed(name) {
  if (name === 'rsbuild-plugin-vanilla-extract') return fs.realpathSync(PLUGIN_DIR);
  const p = path.join(CONFORMANCE_NM, name);
  if (!fs.existsSync(p)) {
    throw new Error(`missing dependency ${p}: run \`pnpm install\` at the workspace root first`);
  }
  return fs.realpathSync(p);
}

function versionOf(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
}

function link(at, target) {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
}

function cleanEnv() {
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_ENV;
  for (const k of Object.keys(env)) {
    if (k.startsWith('RSTEST')) delete env[k];
  }
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return env;
}

function writeAtomic(file, content) {
  const dir = path.join(path.dirname(file), '..', '..', '.edits');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

const pad = (n) => String(n).padStart(3, '0');

function generateFixture(work, fileCount) {
  const packages = [
    '@rsbuild/core',
    '@rslib/core',
    '@vanilla-extract/css',
    '@vanilla-extract/recipes',
    '@vanilla-extract/sprinkles',
    '@vanilla-extract/webpack-plugin',
    'webpack',
    'rsbuild-plugin-vanilla-extract',
  ];
  for (const pkg of packages) link(path.join(work, 'node_modules', pkg), installed(pkg));

  const write = (rel, content) => {
    const abs = path.join(work, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  };

  write('package.json', `${JSON.stringify({ name: 've-bench', private: true, type: 'module' }, null, 2)}\n`);

  write(
    'preload-rss.mjs',
    `process.on('exit', () => {
  process.stderr.write('\\n__BENCH_MAX_RSS__=' + process.resourceUsage().maxRSS + '\\n');
});
`,
  );

  write(
    'src/tokens.ts',
    `export const brandColor = '#102030';
export const surfaceBg = '#f7f8fa';
export const borderColor = '#d8dee6';
export const radiusMd = '8px';
export const spaceScale = { xs: '4px', sm: '8px', md: '12px', lg: '20px' } as const;
`,
  );

  write(
    'src/theme.css.ts',
    `import { createGlobalTheme, createTheme, createThemeContract, globalStyle } from '@vanilla-extract/css';
import { borderColor, brandColor, surfaceBg } from './tokens';

export const vars = createThemeContract({
  color: { brand: null, surface: null, border: null, text: null },
  space: { xs: null, sm: null, md: null, lg: null },
});

export const lightTheme = createTheme(vars, {
  color: { brand: brandColor, surface: surfaceBg, border: borderColor, text: '#111827' },
  space: { xs: '4px', sm: '8px', md: '12px', lg: '20px' },
});

export const darkTheme = createTheme(vars, {
  color: { brand: '#60a5fa', surface: '#111827', border: '#374151', text: '#f9fafb' },
  space: { xs: '4px', sm: '8px', md: '12px', lg: '20px' },
});

export const rootVars = createGlobalTheme(':root', {
  font: { body: 'system-ui, sans-serif' },
});

globalStyle('body', {
  margin: 0,
  fontFamily: rootVars.font.body,
  backgroundColor: vars.color.surface,
  color: vars.color.text,
});
`,
  );

  write(
    'src/sprinkles.css.ts',
    `import { createSprinkles, defineProperties } from '@vanilla-extract/sprinkles';
import { vars } from './theme.css';

const layoutProps = defineProperties({
  conditions: {
    mobile: {},
    tablet: { '@media': 'screen and (min-width: 768px)' },
    desktop: { '@media': 'screen and (min-width: 1024px)' },
  },
  defaultCondition: 'mobile',
  properties: {
    display: ['none', 'flex', 'grid', 'block'],
    flexDirection: ['row', 'column'],
    gap: vars.space,
    padding: vars.space,
  },
});

const colorProps = defineProperties({
  properties: {
    color: vars.color,
    backgroundColor: vars.color,
  },
});

export const sprinkles = createSprinkles(layoutProps, colorProps);
`,
  );

  write(
    'src/shared.css.ts',
    `import { style } from '@vanilla-extract/css';
import { sprinkles } from './sprinkles.css';
import { vars } from './theme.css';

export const surface = style([
  sprinkles({ padding: 'md', backgroundColor: 'surface' }),
  {
    border: \`1px solid \${vars.color.border}\`,
    borderRadius: '8px',
  },
]);

export const focusRing = style({
  selectors: {
    '&:focus-visible': {
      outline: \`2px solid \${vars.color.brand}\`,
      outlineOffset: '2px',
    },
  },
});
`,
  );

  const featureCount = Math.min(10, fileCount);
  const featureExports = Array.from({ length: featureCount }, () => []);

  for (let i = 0; i < fileCount; i++) {
    const id = pad(i);
    const hasRecipe = i % 3 === 0;
    const hasGlobal = i % 5 === 0;
    const hasKeyframes = i % 10 === 0;
    const marker = i === 0 ? "\n  paddingTop: '11px'," : '';

    const cssImports = ['style', 'styleVariants'];
    if (hasGlobal) cssImports.push('globalStyle');
    if (hasKeyframes) cssImports.push('keyframes');

    const pulseDecl = hasKeyframes
      ? `const pulse = keyframes({ '0%': { opacity: 0.7 }, '100%': { opacity: 1 } });\n\n`
      : '';
    const extraCss = [
      hasGlobal ? `globalStyle(\`.\${card} > span\`, { color: vars.color.brand });` : '',
      hasRecipe
        ? `export const action = recipe({
  base: [focusRing, sprinkles({ display: 'flex', gap: 'xs' }), { borderRadius: radiusMd }],
  variants: {
    size: { sm: { fontSize: '12px' }, md: { fontSize: '14px' }, lg: { fontSize: '16px' } },
    tone: { neutral: { color: vars.color.text }, accent: { color: vars.color.brand } },
  },
  compoundVariants: [{ variants: { size: 'lg', tone: 'accent' }, style: { fontWeight: 700 } }],
  defaultVariants: { size: 'md', tone: 'neutral' },
});`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    write(
      `src/components/comp-${id}.css.ts`,
      `import { ${cssImports.join(', ')} } from '@vanilla-extract/css';
${hasRecipe ? "import { recipe } from '@vanilla-extract/recipes';\n" : ''}import { focusRing, surface } from '../shared.css';
import { sprinkles } from '../sprinkles.css';
import { vars } from '../theme.css';
import { radiusMd, spaceScale } from '../tokens';

${pulseDecl}export const card = style([
  surface,
  {
    margin: spaceScale.sm,
    borderRadius: radiusMd,${marker}
    ':hover': { borderColor: vars.color.brand },
    '@media': { 'screen and (min-width: 768px)': { padding: spaceScale.lg } },
    ${hasKeyframes ? 'animation: `${pulse} 1s ease-in-out`,' : ''}
  },
]);

export const badge = styleVariants({
  info: { color: vars.color.text, padding: vars.space.xs },
  accent: { color: vars.color.brand, padding: vars.space.sm },
  muted: { opacity: 0.75, padding: vars.space.xs },
});

${extraCss}
`,
    );

    write(
      `src/components/comp-${id}.ts`,
      `import { ${hasRecipe ? 'action, ' : ''}badge, card } from './comp-${id}.css';

export function renderComp${id}(): string {
  return \`<div class="\${card}"><span class="\${badge.accent}">#${id}</span>${
    hasRecipe ? `<button class="\${action({ size: 'lg', tone: 'accent' })}">ok</button>` : ''
  }</div>\`;
}
`,
    );

    featureExports[i % featureCount].push(id);
  }

  for (let f = 0; f < featureCount; f++) {
    const ids = featureExports[f];
    const imports = ids.map((id) => `import { renderComp${id} } from '../components/comp-${id}';`).join('\n');
    const calls = ids.map((id) => `renderComp${id}()`).join(' + ');
    write(
      `src/features/feat-${f}.ts`,
      `${imports}
export function renderFeature${f}(): string {
  return ${calls};
}
`,
    );
  }

  const featImports = Array.from(
    { length: featureCount },
    (_, f) => `import { renderFeature${f} } from './features/feat-${f}';`,
  ).join('\n');
  const featCalls = Array.from({ length: featureCount }, (_, f) => `renderFeature${f}()`).join(' + ');
  write(
    'src/index.ts',
    `import { lightTheme } from './theme.css';
${featImports}

document.body.className = lightTheme;
document.body.innerHTML = ${featCalls};
`,
  );

  const cacheSnippet = (name) =>
    `performance: {
    printFileSize: false,
    buildCache: process.env.BENCH_CACHE === '1' ? { cacheDirectory: 'node_modules/.cache/${name}' } : false,
  },`;

  write(
    'rsbuild.ours.mjs',
    `import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
  source: { entry: { index: './src/index.ts' } },
  output: { distPath: { root: 'dist-ours' } },
  ${cacheSnippet('ours')}
});
`,
  );

  write(
    'rsbuild.official.mjs',
    `import { defineConfig } from '@rsbuild/core';
import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';

export default defineConfig({
  source: { entry: { index: './src/index.ts' } },
  output: { distPath: { root: 'dist-official' } },
  tools: { rspack: { plugins: [new VanillaExtractPlugin()] } },
  ${cacheSnippet('official')}
});
`,
  );

  write(
    'rslib.ours.mjs',
    `import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false, source: { entry: { index: ['./src/**/*.ts'] } } }],
  output: { target: 'web', distPath: { root: 'dist-rslib' } },
  performance: { printFileSize: false, buildCache: false },
  plugins: [pluginVanillaExtract()],
});
`,
  );
}

const maxRssMiB = (bytesOrKiB) => (process.platform === 'darwin' ? bytesOrKiB / 1024 / 1024 : bytesOrKiB / 1024);

function parseMaxRss(log) {
  const m = /__BENCH_MAX_RSS__=(\d+)/.exec(log);
  return m ? maxRssMiB(Number(m[1])) : undefined;
}

function readVmHwmMiB(pid) {
  if (process.platform !== 'linux' || !pid) return undefined;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /^VmHWM:\s+(\d+)\s+kB$/m.exec(status);
    return m ? Number(m[1]) / 1024 : undefined;
  } catch {
    return undefined;
  }
}

function runTimed(bin, args, cwd, extraEnv = {}) {
  const preload = pathToFileURL(path.join(cwd, 'preload-rss.mjs')).href;
  const start = performance.now();
  const r = spawnSync(process.execPath, ['--import', preload, bin, ...args], {
    cwd,
    env: { ...cleanEnv(), ...extraEnv },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const ms = performance.now() - start;
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) {
    throw new Error(`command failed (${r.status}): ${bin} ${args.join(' ')}\n${log}`);
  }
  return { ms, maxRssMiB: parseMaxRss(log), log };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function readAllExt(dir, ext) {
  if (!fs.existsSync(dir)) return { bytes: 0, text: '' };
  let bytes = 0;
  const parts = [];
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(ext)) continue;
    const content = fs.readFileSync(path.join(e.parentPath, e.name), 'utf8');
    bytes += Buffer.byteLength(content);
    parts.push(content);
  }
  return { bytes, text: parts.join('\n') };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DONE_RE = /built in|build failed in/g;
const FAIL_RE = /build failed in/;

async function measureWatch(work, rsbuildBin, variant, watchEdits) {
  const config = `rsbuild.${variant}.mjs`;
  const distDir = path.join(work, `dist-${variant}`);
  fs.rmSync(distDir, { recursive: true, force: true });
  const preload = pathToFileURL(path.join(work, 'preload-rss.mjs')).href;

  const start = performance.now();
  const proc = spawn(
    process.execPath,
    ['--import', preload, rsbuildBin, 'build', '--watch', '-c', config, '--mode', 'development'],
    { cwd: work, env: { ...cleanEnv(), BENCH_CACHE: '0' } },
  );
  let log = '';
  proc.stdout.on('data', (d) => {
    log += d;
  });
  proc.stderr.on('data', (d) => {
    log += d;
  });

  const doneCount = () => (log.match(DONE_RE) ?? []).length;
  const exited = () => proc.exitCode !== null || proc.signalCode !== null;

  async function waitDone(targetCount, check = () => true, timeoutMs = 120_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (FAIL_RE.test(log)) throw new Error(`watch build failed (${variant}):\n${log.slice(-2000)}`);
      if (doneCount() >= targetCount && check()) return;
      if (exited()) throw new Error(`watch process exited early (${variant}):\n${log.slice(-2000)}`);
      await sleep(20);
    }
    throw new Error(`watch timed out waiting for build #${targetCount} (${variant}):\n${log.slice(-2000)}`);
  }

  const leafFile = path.join(work, 'src/components/comp-000.css.ts');
  const leafOrig = fs.readFileSync(leafFile, 'utf8');
  const rootFile = path.join(work, 'src/tokens.ts');
  const rootOrig = fs.readFileSync(rootFile, 'utf8');

  let initialMs;
  const leafMs = [];
  const rootMs = [];
  let maxRss = undefined;

  try {
    await waitDone(1);
    initialMs = performance.now() - start;

    for (let i = 1; i <= watchEdits; i++) {
      const px = `${11 + i}px`;
      const before = doneCount();
      const t0 = performance.now();
      writeAtomic(leafFile, leafOrig.replace("paddingTop: '11px'", `paddingTop: '${px}'`));
      await waitDone(before + 1, () => readAllExt(distDir, '.css').text.includes(`padding-top: ${px}`));
      leafMs.push(performance.now() - t0);
    }

    for (let i = 1; i <= watchEdits; i++) {
      const color = `#2040${String(10 + i).padStart(2, '0')}`;
      const before = doneCount();
      const t0 = performance.now();
      writeAtomic(rootFile, rootOrig.replace('#102030', color));
      await waitDone(before + 1, () => readAllExt(distDir, '.css').text.includes(color));
      rootMs.push(performance.now() - t0);
    }

    maxRss = readVmHwmMiB(proc.pid);
  } finally {
    writeAtomic(leafFile, leafOrig);
    writeAtomic(rootFile, rootOrig);
    if (!exited()) {
      proc.kill('SIGTERM');
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]);
      if (!exited()) {
        proc.kill('SIGKILL');
        await new Promise((r) => proc.once('exit', r));
      }
    }
    maxRss ??= parseMaxRss(log);
  }

  return {
    initialMs,
    leafMs: median(leafMs),
    rootMs: median(rootMs),
    maxRssMiB: maxRss,
  };
}

function measureBuildSeries(work, rsbuildBin, variant, mode, cache, runs) {
  const config = `rsbuild.${variant}.mjs`;
  const distDir = path.join(work, `dist-${variant}`);
  const cacheDir = path.join(work, `node_modules/.cache/${variant}`);
  const env = { BENCH_CACHE: cache ? '1' : '0' };

  if (cache) {
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.rmSync(distDir, { recursive: true, force: true });
    runTimed(rsbuildBin, ['build', '-c', config, '--mode', mode], work, env);
  }

  const times = [];
  const rss = [];
  for (let i = 0; i < runs; i++) {
    fs.rmSync(distDir, { recursive: true, force: true });
    const res = runTimed(rsbuildBin, ['build', '-c', config, '--mode', mode], work, env);
    times.push(res.ms);
    if (res.maxRssMiB !== undefined) rss.push(res.maxRssMiB);
  }
  const css = readAllExt(distDir, '.css');
  const js = readAllExt(distDir, '.js');
  return {
    ms: median(times),
    maxRssMiB: rss.length ? median(rss) : undefined,
    cssBytes: css.bytes,
    jsBytes: js.bytes,
  };
}

function measureRslib(work, rslibBin, runs) {
  const distDir = path.join(work, 'dist-rslib');
  const times = [];
  const rss = [];
  for (let i = 0; i < runs; i++) {
    fs.rmSync(distDir, { recursive: true, force: true });
    const res = runTimed(rslibBin, ['build', '-c', 'rslib.ours.mjs'], work);
    times.push(res.ms);
    if (res.maxRssMiB !== undefined) rss.push(res.maxRssMiB);
  }
  const css = readAllExt(distDir, '.css');
  const js = readAllExt(distDir, '.js');
  return {
    ms: median(times),
    maxRssMiB: rss.length ? median(rss) : undefined,
    cssBytes: css.bytes,
    jsBytes: js.bytes,
  };
}

const fmtMs = (v) => (v === undefined ? '—' : `${Math.round(v)} ms`);
const fmtRss = (v) => (v === undefined ? '—' : `${v.toFixed(1)} MiB`);
const fmtRatio = (ours, official) =>
  ours !== undefined && official !== undefined ? `${(official / ours).toFixed(2)}x` : '—';
const fmtKiB = (b) => `${(b / 1024).toFixed(1)} KiB`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(PLUGIN_DIR, 'dist/index.js'))) {
    throw new Error('plugin dist/index.js is missing; run `pnpm build` first');
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 've-bench-'));
  try {
    generateFixture(work, opts.files);
    const rsbuildBin = path.join(work, 'node_modules/@rsbuild/core/bin/rsbuild.js');
    const rslibBin = path.join(work, 'node_modules/@rslib/core/bin/rslib.js');

    const variants = opts.only === 'both' ? ['ours', 'official'] : [opts.only];
    const results = { ours: {}, official: {}, rslib: undefined };

    for (const v of variants) {
      results[v].coldProd = measureBuildSeries(work, rsbuildBin, v, 'production', false, opts.runs);
      results[v].coldDev = measureBuildSeries(work, rsbuildBin, v, 'development', false, opts.runs);
      results[v].warmProd = measureBuildSeries(work, rsbuildBin, v, 'production', true, opts.runs);
      results[v].watch = await measureWatch(work, rsbuildBin, v, opts.watchEdits);
    }

    if (opts.rslib && opts.only !== 'official') {
      results.rslib = measureRslib(work, rslibBin, opts.runs);
    }

    const totalStyleFiles = opts.files + 3;
    console.log(
      `Benchmark: ${totalStyleFiles} style files (${opts.files} components + theme/sprinkles/shared), median of ${opts.runs} runs (${opts.watchEdits} watch edits)`,
    );
    console.log(
      `Node ${process.version} | ${os.platform()} ${os.arch()} | ${os.cpus()[0]?.model ?? 'cpu'} (${os.cpus().length} cores)`,
    );
    console.log(
      `@rsbuild/core@${versionOf(installed('@rsbuild/core'))} | @vanilla-extract/css@${versionOf(installed('@vanilla-extract/css'))} | @vanilla-extract/webpack-plugin@${versionOf(installed('@vanilla-extract/webpack-plugin'))}`,
    );
    console.log('');

    const rows = [
      [
        'Cold build (prod)',
        results.ours.coldProd?.ms,
        results.official.coldProd?.ms,
        results.ours.coldProd?.maxRssMiB,
        results.official.coldProd?.maxRssMiB,
      ],
      [
        'Cold build (dev)',
        results.ours.coldDev?.ms,
        results.official.coldDev?.ms,
        results.ours.coldDev?.maxRssMiB,
        results.official.coldDev?.maxRssMiB,
      ],
      [
        'Warm build (prod, cache)',
        results.ours.warmProd?.ms,
        results.official.warmProd?.ms,
        results.ours.warmProd?.maxRssMiB,
        results.official.warmProd?.maxRssMiB,
      ],
      [
        'Watch initial (dev)',
        results.ours.watch?.initialMs,
        results.official.watch?.initialMs,
        results.ours.watch?.maxRssMiB,
        results.official.watch?.maxRssMiB,
      ],
      ['Watch edit (leaf .css.ts)', results.ours.watch?.leafMs, results.official.watch?.leafMs, undefined, undefined],
      ['Watch edit (root tokens.ts)', results.ours.watch?.rootMs, results.official.watch?.rootMs, undefined, undefined],
    ];

    console.log('| Scenario | Ours | Official (webpack-plugin) | Speedup | Ours Peak RSS | Official Peak RSS |');
    console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [label, oMs, offMs, oRss, offRss] of rows) {
      console.log(
        `| ${label} | ${fmtMs(oMs)} | ${fmtMs(offMs)} | ${fmtRatio(oMs, offMs)} | ${fmtRss(oRss)} | ${fmtRss(offRss)} |`,
      );
    }

    console.log('');
    for (const v of variants) {
      const p = results[v].coldProd;
      const d = results[v].coldDev;
      console.log(
        `Output (${v}): prod CSS ${fmtKiB(p.cssBytes)}, prod JS ${fmtKiB(p.jsBytes)} | dev CSS ${fmtKiB(d.cssBytes)}, dev JS ${fmtKiB(d.jsBytes)}`,
      );
    }
    if (results.rslib) {
      console.log(
        `Rslib bundleless (ours): ${fmtMs(results.rslib.ms)} | Peak RSS ${fmtRss(results.rslib.maxRssMiB)} | CSS ${fmtKiB(results.rslib.cssBytes)}, JS ${fmtKiB(results.rslib.jsBytes)}`,
      );
    }
    if (opts.json) {
      console.log('');
      console.log(JSON.stringify(results, null, 2));
    }
  } finally {
    if (opts.keep) {
      console.log(`Kept benchmark workspace: ${work}`);
    } else {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
}

main();

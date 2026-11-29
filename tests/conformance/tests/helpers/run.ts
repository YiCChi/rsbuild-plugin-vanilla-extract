// Builds every fixture with both plugins (and upstream's snapshots through the same CSS
// pipeline), opens the outputs in Chromium and reduces everything to one summary per
// fixture, which the tests assert on and the README table is rendered from.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Browser } from 'playwright';

import { EXCEPTIONS } from '../expected';
import {
  ASSERTIONS,
  CSS_SNAPSHOTS,
  inlineSnapshot,
  MODULE_SNAPSHOTS,
  parseModuleSnapshot,
  RECIPE_EXPORTS,
} from '../upstream-compiler';
import { diffPng, launch, openPage, type PageResult, type PixelDiff, VIEWPORTS, type Viewport } from './browser';
import {
  type CssStatus,
  compareCss,
  compareNames,
  type Deviations,
  deviations,
  exportedKeys,
  type NamesStatus,
  prefixes,
} from './compare';
import {
  canonicalize,
  cssUrls,
  fileHashes,
  type Ident,
  normalizeCss,
  type RuleStats,
  ruleStats,
  topLevelNodes,
} from './css';
import {
  build,
  emittedJs,
  FIXTURES,
  type FixtureSpec,
  linkedCss,
  MODES,
  type Mode,
  type Output,
  pool,
  prepare,
  snapshotFile,
  styleFiles,
  VARIANTS,
} from './project';

export type UpstreamStatus = 'identical' | 'pipeline' | 'renamed' | 'urls' | 'different';

export interface UpstreamCheck {
  /** What was compared, e.g. `css-snapshot`, `compiler.test.ts:129 styles.css.ts`. */
  what: string;
  status: UpstreamStatus;
  deviations: Deviations;
  details: string[];
}

export interface ModeSummary {
  ours: {
    ok: boolean;
    log: string;
    errors: string[];
    /** Paths the page requested that the output does not have. */
    missing: string[];
    cssRules: number;
    body: string;
    colors: string[];
    /** `url()` targets of the emitted CSS (not data URIs) and whether each file exists. */
    assets: Array<{ url: string; exists: boolean }>;
    /** Exported strings that look like an emitted file's URL, and whether it exists. */
    exportedAssets: Array<{ url: string; exists: boolean }>;
  };
  official: { ok: boolean; log: string };
  rawOk: { ours: boolean; official: boolean; log: string };
  /** Against the official build (absent when it failed). */
  names?: NamesStatus;
  css?: CssStatus;
  /** Without Lightning CSS and minification. */
  rawCss?: CssStatus;
  rawStats?: { ours: RuleStats; official: RuleStats };
  /** Emitted JS of `web` (and `index.html`), byte for byte; production only. */
  js?: { identical: boolean; details: string[] };
  /** CSS requests of each style module (development bundle of `probe`): ours vs official. */
  cssImports?: { identical: boolean; details: string[] };
  /** Debug prefixes that differ from the official build, from JS values, DOM and CSS. */
  deviations?: Deviations;
  /** The same identifier with two prefixes inside one build (JS vs CSS): must be empty. */
  conflicts: string[];
  /** Top-level CSS nodes of ours removed per `EXCEPTIONS[...].oursOnlyCss` (Lightning CSS, raw). */
  removedCss?: { css: string[]; raw: string[] };
  screenshots?: Record<Viewport, PixelDiff>;
  /** Upstream's CSS expectations: the e2e snapshot, or the compiler tests' CSS snapshots. */
  upstreamCss: UpstreamCheck[];
  /** Upstream's module expectations (compiler tests): exports, CSS imports, assertions. */
  upstreamModule: UpstreamCheck[];
}

export interface Summary {
  name: string;
  family: FixtureSpec['family'];
  modes: Record<Mode, ModeSummary>;
}

export interface RunResult {
  summaries: Summary[];
  dirs: string[];
  timings: { buildMs: number; browserMs: number; totalMs: number; builds: number };
}

const merge = (...lists: Ident[][]) => lists.flat();

/** Paths of the `.vanilla.css` modules a style module requires, in order (development bundle). */
export function cssImportsOf(js: string, file: string): string[] | undefined {
  const start = js.indexOf(`"./${file}"(`);
  if (start === -1) return undefined;
  const rest = js.slice(start + 1);
  const end = rest.search(/\n"[^"\n]+"\(/);
  const body = end === -1 ? rest : rest.slice(0, end);
  return [...body.matchAll(/__webpack_require__\("(?:\.\/)?([^"!]+?)\.vanilla\.css!=!/g)].map((m) => m[1] as string);
}

/** Files in an output a URL points at (`/static/...`, relative to the output root). */
const assetExists = (webDir: string, url: string) =>
  url.startsWith('/') && fs.existsSync(path.join(webDir, decodeURIComponent(url.split(/[?#]/)[0] as string)));

function exportedUrls(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string' && /^\/static\/.+\.\w+$/.test(value)) out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) exportedUrls(v, out);
  return out;
}

const replaceUrls = (s: string) => s.replace(/url\([^)]*\)/g, 'url(<asset>)');

async function compareUpstreamCss(
  what: string,
  expected: string,
  oursRaw: string,
  hashes: Map<string, string>,
  exported: Set<string>,
  urls: string | undefined,
): Promise<UpstreamCheck> {
  const fix = urls ? replaceUrls : (s: string) => s;
  const want = topLevelNodes(fix(await normalizeCss(expected)));
  const got = topLevelNodes(fix(await normalizeCss(oursRaw)));
  // Every expected node in order (a file's CSS is one part of the page's stylesheet).
  const subsequence = (a: string[], b: string[]) => {
    let i = 0;
    for (const n of b) if (i < a.length && n === a[i]) i++;
    return i === a.length;
  };
  if (subsequence(want, got))
    return { what, status: urls ? 'urls' : 'identical', deviations: {}, details: urls ? [urls] : [] };
  const cw = want.map((n) => canonicalize(n, hashes, 'css'));
  const cg = got.map((n) => canonicalize(n, hashes, 'css'));
  if (
    subsequence(
      cw.map((c) => c.text),
      cg.map((c) => c.text),
    )
  ) {
    return {
      what,
      status: 'renamed',
      deviations: deviations(
        prefixes(merge(...cw.map((c) => c.idents))).map,
        prefixes(merge(...cg.map((c) => c.idents))).map,
        exported,
      ),
      details: urls ? [urls] : [],
    };
  }
  return { what, status: 'different', deviations: {}, details: [`expected, in order:\n${want.join('\n')}`] };
}

async function summarizeMode(
  browser: Browser,
  spec: FixtureSpec,
  dir: string,
  mode: Mode,
  outs: Map<string, Output>,
): Promise<ModeSummary> {
  const hashes = fileHashes(styleFiles(dir, spec, { all: true }), spec.rootName);
  const get = (v: string) => outs.get(`${v}-${mode}`) as Output;
  const ours = get('ours');
  const official = get('official');
  const oursRaw = get('ours-raw');
  const officialRaw = get('official-raw');
  const snapshot = outs.get(`snapshot-${mode}`);
  const shots = Object.keys(VIEWPORTS) as Viewport[];

  const oursPage: PageResult | undefined = ours.ok ? await openPage(browser, ours.web, { shots }) : undefined;
  const summary: ModeSummary = {
    ours: {
      ok: ours.ok,
      log: ours.ok ? '' : ours.log,
      errors: oursPage?.errors ?? [],
      missing: oursPage?.missing ?? [],
      cssRules: oursPage?.cssRules ?? 0,
      body: oursPage?.body ?? '',
      colors: oursPage?.colors ?? [],
      assets: [],
      exportedAssets: [],
    },
    official: { ok: official.ok, log: official.ok ? '' : official.log },
    rawOk: {
      ours: oursRaw.ok,
      official: officialRaw.ok,
      log: [oursRaw, officialRaw]
        .filter((o) => !o.ok)
        .map((o) => o.log)
        .join('\n'),
    },
    conflicts: [],
    upstreamCss: [],
    upstreamModule: [],
  };
  if (!ours.ok || !oursPage) return summary;
  const oursCss = linkedCss(ours.web);
  summary.ours.assets = cssUrls(oursCss).map((url) => ({ url, exists: assetExists(ours.web, url) }));
  const oursProbe = await openPage(browser, ours.probe, { probe: true });
  summary.ours.errors.push(...oursProbe.errors);
  summary.ours.missing.push(...oursProbe.missing.filter((m) => !summary.ours.missing.includes(m)));
  summary.ours.exportedAssets = exportedUrls(oursProbe.exports).map((url) => ({
    url,
    exists: assetExists(ours.probe, url),
  }));
  const exported = exportedKeys(oursProbe.exports, hashes);
  const oursRawCss = oursRaw.ok ? linkedCss(oursRaw.web) : '';

  if (official.ok) {
    const officialPage = await openPage(browser, official.web, { shots });
    const officialProbe = await openPage(browser, official.probe, { probe: true });
    const names = compareNames(
      { exports: officialProbe.exports, body: officialPage.body },
      { exports: oursProbe.exports, body: oursPage.body },
      hashes,
    );
    // A documented exception: CSS only ours emits, taken out before comparing.
    const only = EXCEPTIONS[spec.name]?.oursOnlyCss;
    const removed: { css: string[]; raw: string[] } = { css: [], raw: [] };
    const without = async (css: string, into: string[]) => {
      if (!only) return css;
      const nodes = topLevelNodes(await normalizeCss(css));
      into.push(...nodes.filter((n) => only.test(n)));
      return nodes.filter((n) => !only.test(n)).join('\n');
    };
    const css = await compareCss(
      only ? topLevelNodes(await normalizeCss(linkedCss(official.web))).join('\n') : linkedCss(official.web),
      await without(oursCss, removed.css),
      hashes,
    );
    summary.names = names.status;
    summary.css = css.status;
    const officialIdents = [names.idents[0], css.idents[0]];
    const oursIdents = [names.idents[1], css.idents[1]];
    if (oursRaw.ok && officialRaw.ok) {
      const officialRawCss = linkedCss(officialRaw.web);
      const raw = await compareCss(
        only ? topLevelNodes(await normalizeCss(officialRawCss)).join('\n') : officialRawCss,
        await without(oursRawCss, removed.raw),
        hashes,
      );
      if (only) summary.removedCss = removed;
      summary.rawCss = raw.status;
      summary.rawStats = { ours: ruleStats(oursRawCss), official: ruleStats(officialRawCss) };
      officialIdents.push(raw.idents[0]);
      oursIdents.push(raw.idents[1]);
    }
    const a = prefixes(merge(...officialIdents));
    const b = prefixes(merge(...oursIdents));
    summary.conflicts.push(...a.conflicts.map((c) => `official: ${c}`), ...b.conflicts.map((c) => `ours: ${c}`));
    summary.deviations = deviations(a.map, b.map, exported);
    summary.screenshots = Object.fromEntries(
      shots.map((v) => [v, diffPng(officialPage.screenshots[v] as Buffer, oursPage.screenshots[v] as Buffer)]),
    ) as Record<Viewport, PixelDiff>;

    if (mode === 'production') {
      const details: string[] = [];
      const html = (d: string) => fs.readFileSync(path.join(d, 'index.html'), 'utf8');
      if (html(official.web) !== html(ours.web)) details.push('index.html differs');
      const oj = new Map(emittedJs(official.web));
      const uj = new Map(emittedJs(ours.web));
      for (const f of new Set([...oj.keys(), ...uj.keys()])) {
        const x = oj.get(f);
        const y = uj.get(f);
        if (x !== y) details.push(`${f}: official ${x?.length ?? 'missing'} B, ours ${y?.length ?? 'missing'} B`);
      }
      summary.js = { identical: details.length === 0, details };
    } else {
      // Development bundles name modules by request: which CSS each style module imports.
      const oj = emittedJs(official.probe)
        .map(([, s]) => s)
        .join('\n');
      const uj = emittedJs(ours.probe)
        .map(([, s]) => s)
        .join('\n');
      const details: string[] = [];
      for (const f of styleFiles(dir, spec)) {
        const x = JSON.stringify(cssImportsOf(oj, f));
        const y = JSON.stringify(cssImportsOf(uj, f));
        if (x !== y) details.push(`${f}: official ${x}, ours ${y}`);
      }
      summary.cssImports = { identical: details.length === 0, details };
    }
  } else {
    // No official build to compare with: still check JS and CSS of ours agree.
    const names = compareNames(
      { exports: oursProbe.exports, body: oursPage.body },
      { exports: null, body: '' },
      hashes,
    );
    const css = canonicalize(await normalizeCss(oursCss), hashes, 'css');
    summary.conflicts.push(...prefixes(merge(names.idents[0], css.idents)).conflicts.map((c) => `ours: ${c}`));
  }

  // Upstream's e2e CSS snapshot: webpack + css-loader + mini-css-extract, no Lightning CSS.
  const file = snapshotFile(spec, mode);
  if (file) {
    const expected = fs.readFileSync(file, 'utf8');
    if (oursRaw.ok && (await normalizeCss(oursRawCss)) === expected) {
      summary.upstreamCss.push({ what: 'css-snapshot', status: 'identical', deviations: {}, details: [] });
    } else if (snapshot?.ok) {
      const raw = oursRaw.ok ? await compareCss(expected, oursRawCss, hashes) : undefined;
      const cmp = raw?.status === 'renamed' ? raw : await compareCss(linkedCss(snapshot.web), oursCss, hashes);
      const status: UpstreamStatus =
        cmp.status === 'identical' || cmp.status === 'equivalent'
          ? 'pipeline'
          : cmp.status === 'renamed'
            ? 'renamed'
            : 'different';
      summary.upstreamCss.push({
        what: 'css-snapshot',
        status,
        deviations: deviations(prefixes(cmp.idents[0]).map, prefixes(cmp.idents[1]).map, exported),
        details: [],
      });
    } else {
      summary.upstreamCss.push({
        what: 'css-snapshot',
        status: 'different',
        deviations: {},
        details: [snapshot?.log ?? ''],
      });
    }
  }

  // Upstream's compiler tests.
  for (const s of CSS_SNAPSHOTS.filter((x) => x.fixture === spec.name && x.mode === mode)) {
    summary.upstreamCss.push(
      await compareUpstreamCss(
        `compiler.test.ts:${s.line} ${s.what}`,
        inlineSnapshot(s.line),
        oursRawCss,
        hashes,
        exported,
        s.urls,
      ),
    );
  }
  const oursProbeJs = emittedJs(ours.probe)
    .map(([, s]) => s)
    .join('\n');
  const exportsOf = (f: string) => (oursProbe.exports as Record<string, Record<string, unknown>> | undefined)?.[f];
  const compareStrings = (what: string, pairs: Array<[string, string, string]>): UpstreamCheck => {
    const details: string[] = [];
    const want: Ident[] = [];
    const got: Ident[] = [];
    let canonicalSame = true;
    for (const [label, expected, actual] of pairs) {
      if (expected === actual) continue;
      const a = canonicalize(expected, hashes, 'js');
      const b = canonicalize(actual, hashes, 'js');
      if (a.text !== b.text) canonicalSame = false;
      want.push(...a.idents);
      got.push(...b.idents);
      details.push(`${label}: expected ${expected}, got ${actual}`);
    }
    return {
      what,
      status: details.length === 0 ? 'identical' : canonicalSame ? 'renamed' : 'different',
      deviations: deviations(prefixes(want).map, prefixes(got).map, exported),
      details,
    };
  };
  for (const m of MODULE_SNAPSHOTS.filter((x) => x.fixture === spec.name && x.mode === mode)) {
    const { imports, exports } = parseModuleSnapshot(m.line);
    const ns = exportsOf(m.file);
    summary.upstreamModule.push(
      compareStrings(
        `compiler.test.ts:${m.line} exports of ${m.file}`,
        Object.entries(exports).map(([k, v]) => [
          k,
          v,
          typeof ns?.[k] === 'string' ? (ns[k] as string) : JSON.stringify(ns?.[k]),
        ]),
      ),
    );
    // Development bundles only: production ones concatenate modules.
    if (mode === 'development') {
      const actual = cssImportsOf(oursProbeJs, m.file);
      summary.upstreamModule.push({
        what: `compiler.test.ts:${m.line} CSS imports of ${m.file}`,
        status: JSON.stringify(actual) === JSON.stringify(imports) ? 'identical' : 'different',
        deviations: {},
        details:
          JSON.stringify(actual) === JSON.stringify(imports)
            ? []
            : [`expected ${imports.join(', ')}, got ${actual?.join(', ')}`],
      });
    }
  }
  if (mode === 'development') {
    const recipes = RECIPE_EXPORTS.filter((r) => r.fixture === spec.name);
    if (recipes.length) {
      summary.upstreamModule.push(
        compareStrings(
          `compiler.test.ts:449 recipe class names`,
          recipes.map((r) => {
            let v: unknown = exportsOf(r.file);
            for (const k of r.path) v = (v as Record<string, unknown> | undefined)?.[k];
            return [r.path.join('.'), r.value, String(v)];
          }),
        ),
      );
    }
  }
  for (const a of ASSERTIONS.filter((x) => x.fixture === spec.name && x.mode === mode)) {
    const what = `compiler.test.ts:${a.line} ${a.check.kind}`;
    let ok: boolean;
    let detail: string;
    if (a.check.kind === 'imports') {
      const actual = cssImportsOf(oursProbeJs, a.check.file);
      ok = JSON.stringify(actual) === JSON.stringify(a.check.imports);
      detail = `${a.check.file}: ${actual?.join(', ')}`;
    } else if (a.check.kind === 'no-css') {
      const file = a.check.file;
      const own = canonicalize(oursRawCss, hashes, 'css').idents.filter((id) => id.file === file && !id.isVar);
      // An identifier of the file inside the CSS would be a rule of its own (it only composes).
      ok = own.length === 0;
      detail = own.map((i) => `${i.prefix}__${i.key}`).join(', ');
    } else {
      ok = (await normalizeCss(oursRawCss)).includes(a.check.text);
      detail = a.check.text;
    }
    summary.upstreamModule.push({
      what,
      status: ok ? 'identical' : 'different',
      deviations: {},
      details: ok ? [] : [detail],
    });
  }
  return summary;
}

export async function runAll(fixtures: FixtureSpec[] = FIXTURES): Promise<RunResult> {
  const t0 = Date.now();
  const dirs: string[] = [];
  try {
    for (const spec of fixtures) dirs.push(prepare(spec));
    const tasks: Array<() => Promise<[number, Output]>> = [];
    fixtures.forEach((spec, i) => {
      for (const mode of MODES) {
        for (const variant of VARIANTS) tasks.push(async () => [i, await build(dirs[i] as string, variant, mode)]);
        if (snapshotFile(spec, mode)) tasks.push(async () => [i, await build(dirs[i] as string, 'snapshot', mode)]);
      }
    });
    const concurrency = Math.max(2, Math.min(8, Math.floor(os.availableParallelism() / 2)));
    const built = await pool(concurrency, tasks);
    const t1 = Date.now();
    const outs = fixtures.map(() => new Map<string, Output>());
    for (const [i, out] of built) outs[i]?.set(`${out.variant}-${out.mode}`, out);

    const browser = await launch();
    let summaries: Summary[];
    try {
      summaries = await pool(
        4,
        fixtures.map((spec, i) => async () => {
          const modes = {} as Record<Mode, ModeSummary>;
          for (const mode of MODES)
            modes[mode] = await summarizeMode(browser, spec, dirs[i] as string, mode, outs[i] as Map<string, Output>);
          return { name: spec.name, family: spec.family, modes };
        }),
      );
    } finally {
      await browser.close();
    }
    const t2 = Date.now();
    return {
      summaries,
      dirs,
      timings: { buildMs: t1 - t0, browserMs: t2 - t1, totalMs: t2 - t0, builds: tasks.length },
    };
  } catch (err) {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    throw err;
  }
}

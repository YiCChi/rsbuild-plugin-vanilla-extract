// Conformance with vanilla-extract's own test material: every fixture of upstream's
// e2e and compiler tests that runs outside Next.js and Vite plugins, plus this
// repository's supplemental fixtures, is built with this plugin and with
// @vanilla-extract/webpack-plugin on the same Rsbuild, then compared (exported values,
// rendered DOM, CSS before and after Lightning CSS, production JS, CSS imports,
// screenshots) and checked against upstream's snapshots. See README.md.
//
// CONFORMANCE_VERSIONS (after scripts/conformance-versions.mjs): a run at other versions of
// vanilla-extract than the lockfile's compares with the official plugin only. Upstream's
// snapshots and the README table describe the run at the lockfile's versions.
import fs from 'node:fs';
import path from 'node:path';

import { rmDir } from '@rsbuild-plugin-vanilla-extract/harness';
import { probeChromium } from '@rsbuild-plugin-vanilla-extract/harness/browser';
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import {
  EXCEPTIONS,
  NO_SCOPE_DUPLICATES,
  OFFICIAL_FAILS,
  SCOPE_SINCE,
  TEMPLATE_STRING_PATHS_COLORS,
  UPSTREAM_DIFFERENCES,
} from './expected';
import { CONFORMANCE_DIR, FIXTURES, MODES } from './helpers/project';
import {
  documentedSubset,
  expectedDeviations,
  HEADER,
  jsDifferencesMatch,
  MARKERS,
  renderDeviations,
  renderTable,
  replaceSection,
  row,
  upstreamStatus,
} from './helpers/report';
import { type RunResult, runAll, type Summary } from './helpers/run';

const OTHER_VERSIONS = Boolean(process.env.CONFORMANCE_VERSIONS);

const W = '@vanilla-extract/webpack-plugin';
const I = '@vanilla-extract/integration';
const C = '@vanilla-extract/css';
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** The directory of package `name` as `from` resolves it. */
const resolve = (from: string, name: string) => fs.realpathSync(path.join(from, 'node_modules', name));
const versionOf = (dir: string): string => readJson(path.join(dir, 'package.json')).version;
/** `a` is older than `b` (x.y.z). */
const older = (a: string, b: string) => {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i]! < y[i]!;
};
/** The @vanilla-extract/css the fixtures build with. */
const cssVersion = versionOf(resolve(CONFORMANCE_DIR, C));

// Exported values and screenshots come from Chromium, which needs system libraries a
// bare Linux box may lack. Locally, skip with the reason (like tests/e2e); in CI
// (CI=true) a missing browser is a failure.
const launchError = await probeChromium({
  onError: (err) => {
    const bar = '!'.repeat(78);
    console.warn(
      `\n${bar}\n[conformance] SKIPPED: Chromium cannot start, nothing was compared. Set CI=1 to make this fail.\n${err.message}\n${bar}\n`,
    );
  },
});

describe.skipIf(Boolean(launchError))('conformance', () => {
  let run: RunResult;
  const summary = (name: string): Summary => {
    const s = run.summaries.find((x) => x.name === name);
    if (!s) throw new Error(`no summary for ${name}`);
    return s;
  };

  beforeAll(async () => {
    run = await runAll();
    const { buildMs, browserMs, totalMs, builds } = run.timings;
    console.log(
      `[conformance] ${FIXTURES.length} fixtures, ${builds} builds in ${(buildMs / 1000).toFixed(1)} s, ` +
        `browser ${(browserMs / 1000).toFixed(1)} s, total ${(totalMs / 1000).toFixed(1)} s`,
    );
  });

  afterAll(() => {
    for (const dir of run?.dirs ?? []) rmDir(dir);
  });

  test.skipIf(!OTHER_VERSIONS)('the official build runs on the versions CONFORMANCE_VERSIONS names', () => {
    const workspace = fs.readFileSync(path.join(CONFORMANCE_DIR, '../../pnpm-workspace.yaml'), 'utf8');
    const catalog = /^catalog:\n(?:(?: .*)?\n)*/m.exec(workspace)?.[0] ?? '';
    const entry = (name: string) => new RegExp(`^ {2}'${name}': (\\S+)$`, 'm').exec(catalog)?.[1];
    const floor: Record<string, string> = readJson(path.join(CONFORMANCE_DIR, 'floor.json'));
    // The specs of scripts/conformance-versions.mjs; `latest` is what it wrote to the catalog.
    const expected: Record<string, string | undefined> = { [W]: entry(W), [I]: entry(I), [C]: entry(C) };
    for (const spec of (process.env.CONFORMANCE_VERSIONS ?? '').split(/\s+/).filter(Boolean)) {
      if (spec === 'floor') Object.assign(expected, floor);
      else if (spec !== 'latest') {
        const at = spec.lastIndexOf('@');
        if (Object.hasOwn(expected, spec.slice(0, at))) expected[spec.slice(0, at)] = spec.slice(at + 1);
      }
    }
    // Each package as the one before it on the official build's path resolves it.
    const modules = (dir: string) => dir.slice(0, dir.lastIndexOf(`${path.sep}node_modules${path.sep}`));
    const w = resolve(CONFORMANCE_DIR, W);
    const i = resolve(modules(w), I);
    const c = resolve(modules(i), C);
    expect({ [W]: versionOf(w), [I]: versionOf(i), [C]: versionOf(c) }).toEqual(expected);
    // The integration is one the webpack plugin allows (`overrides` would install any).
    const range: string = readJson(path.join(w, 'package.json')).dependencies[I];
    const [low, high] = [range.replace(/^\^/, ''), versionOf(i)];
    expect(range.startsWith('^') && low.split('.')[0] === high.split('.')[0] && !older(high, low), range).toBe(true);
    // The floor integration is the lowest the floor webpack plugin allows.
    if (versionOf(w) === floor[W]) expect(range).toBe(`^${floor[I]}`);
    // One copy of @vanilla-extract/css: the one the fixtures import is the official build's.
    expect(resolve(CONFORMANCE_DIR, C)).toBe(c);
  });

  describe.each(FIXTURES.map((f) => f.name))('%s', (name) => {
    const spec = FIXTURES.find((f) => f.name === name);
    const officialFails = OFFICIAL_FAILS[name];
    const exception = EXCEPTIONS[name];

    test('builds with both plugins (or the official one fails as recorded); ours renders without errors', () => {
      for (const mode of MODES) {
        const m = summary(name).modes[mode];
        expect(m.ours.ok, `ours, ${mode}:\n${m.ours.log}`).toBe(true);
        expect(m.rawOk.ours, `ours raw, ${mode}:\n${m.rawOk.log}`).toBe(true);
        expect(m.ours.errors, `page errors, ours, ${mode}`).toEqual([]);
        expect(m.ours.missing, `requests the output cannot serve, ours, ${mode}`).toEqual(spec?.publicUrls ?? []);
        expect(m.ours.cssRules, `CSS reached the page, ours, ${mode}`).toBeGreaterThan(0);
        if (officialFails) {
          expect(m.official.ok, `official, ${mode}: expected to fail`).toBe(false);
          expect(m.official.log).toMatch(officialFails.error);
        } else {
          expect(m.official.ok, `official, ${mode}:\n${m.official.log}`).toBe(true);
          expect(m.rawOk.official, `official raw, ${mode}:\n${m.rawOk.log}`).toBe(true);
        }
        // An identifier has one name per build, in its CSS and in its JS values alike.
        expect(m.conflicts, mode).toEqual([]);
      }
    });

    test('assets the CSS or the exports point at are emitted', () => {
      for (const mode of MODES) {
        const { assets, exportedAssets } = summary(name).modes[mode].ours;
        const publicUrls = new Set(spec?.publicUrls ?? []);
        for (const a of [...assets, ...exportedAssets]) {
          if (!publicUrls.has(a.url)) expect(a, mode).toEqual({ url: a.url, exists: true });
        }
      }
    });

    test.skipIf(Boolean(officialFails))('production: names, DOM, CSS and JS identical to the official plugin', () => {
      const m = summary(name).modes.production;
      expect(m.names).toBe('identical');
      expect(m.deviations).toEqual({});
      if (exception?.oursOnlyCss) {
        expect(m.removedCss?.css.length, 'the CSS only ours emits is there').toBeGreaterThan(0);
        expect(['identical', 'equivalent']).toContain(m.css);
      } else {
        expect(m.css).toBe('identical');
      }
      if (exception?.js)
        expect(jsDifferencesMatch(exception.js, m.js?.details ?? []), JSON.stringify(m.js?.details)).toBe(true);
      else expect(m.js, JSON.stringify(m.js?.details)).toEqual({ identical: true, details: [] });
    });

    test.skipIf(Boolean(officialFails))('development: differences are the documented deviations only', () => {
      const m = summary(name).modes.development;
      expect(['identical', 'renamed']).toContain(m.names);
      expect(['identical', 'equivalent', 'renamed']).toContain(m.css);
      expect(m.deviations).toEqual(expectedDeviations(name, 'development'));
      // Every style module imports the same CSS modules, in the same order.
      expect(m.cssImports, JSON.stringify(m.cssImports?.details)).toEqual({ identical: true, details: [] });
    });

    test.skipIf(Boolean(officialFails))('raw CSS (no Lightning CSS, no minifier): same rules, none twice', () => {
      for (const mode of MODES) {
        const m = summary(name).modes[mode];
        const stats = m.rawStats;
        expect(stats, mode).toBeDefined();
        const repeated = older(cssVersion, SCOPE_SINCE) ? (NO_SCOPE_DUPLICATES[name] ?? 0) : 0;
        const twice = (d?: unknown[]) => `${mode}: rules emitted twice: ${JSON.stringify(d)}`;
        expect(stats?.ours.duplicates.length, twice(stats?.ours.duplicates)).toBe(repeated);
        expect(stats?.official.duplicates.length, twice(stats?.official.duplicates)).toBe(repeated);
        expect(stats?.ours.rules, mode).toBe((stats?.official.rules ?? 0) + (m.removedCss?.raw.length ?? 0));
        const allowed = mode === 'production' ? ['identical', 'equivalent'] : ['identical', 'equivalent', 'renamed'];
        expect(allowed, mode).toContain(m.rawCss);
      }
    });

    test.skipIf(Boolean(officialFails))('screenshots identical to the official plugin (desktop, mobile)', () => {
      for (const mode of MODES) {
        for (const [viewport, d] of Object.entries(summary(name).modes[mode].screenshots ?? {})) {
          if (exception?.screenshot)
            expect(d.pixels, `${mode} ${viewport}: documented visual difference`).toBeGreaterThan(0);
          else expect({ mode, viewport, ...d }).toEqual({ mode, viewport, pixels: 0, ratio: 0, sameSize: true });
        }
      }
    });

    test.skipIf(OTHER_VERSIONS)(
      "upstream's expectations hold, up to the CSS pipeline and documented differences",
      () => {
        for (const mode of MODES) {
          const m = summary(name).modes[mode];
          for (const c of [...m.upstreamCss, ...m.upstreamModule]) {
            const known = UPSTREAM_DIFFERENCES[name]?.[c.what];
            if (known) {
              expect(c.details, c.what).toEqual(known.details);
              continue;
            }
            const allowed =
              mode === 'production' ? ['identical', 'pipeline', 'urls'] : ['identical', 'pipeline', 'urls', 'renamed'];
            expect(allowed, `${c.what}: ${c.details.join('\n')}`).toContain(c.status);
            expect(documentedSubset(name, c.deviations), `${c.what}: ${JSON.stringify(c.deviations)}`).toBe(true);
            expect(upstreamStatus(name, c), c.what).not.toBe('❌');
          }
        }
      },
    );

    test('table row has no ❌', () => {
      const cells = row(summary(name));
      const bad = HEADER.filter((h, i) => !(OTHER_VERSIONS && h.startsWith('Upstream')) && cells[i]?.includes('❌'));
      expect(bad, cells.join(' | ')).toEqual([]);
    });
  });

  test.skipIf(OTHER_VERSIONS)('every recorded upstream difference and exception was met', () => {
    for (const [name, byCheck] of Object.entries(UPSTREAM_DIFFERENCES)) {
      const checks = MODES.flatMap((m) => [
        ...summary(name).modes[m].upstreamCss,
        ...summary(name).modes[m].upstreamModule,
      ]).map((c) => c.what);
      for (const what of Object.keys(byCheck)) expect(checks, name).toContain(what);
    }
    for (const name of [...Object.keys(EXCEPTIONS), ...Object.keys(OFFICIAL_FAILS)])
      expect(FIXTURES.map((f) => f.name)).toContain(name);
  });

  test('template-string-paths renders the colors its style files define', () => {
    for (const mode of MODES) {
      expect(summary('template-string-paths').modes[mode].ours.colors, mode).toEqual(TEMPLATE_STRING_PATHS_COLORS);
    }
  });

  // The README table states what this run verified.
  test.skipIf(OTHER_VERSIONS)('README results table is current', () => {
    const file = path.join(CONFORMANCE_DIR, 'README.md');
    const before = fs.readFileSync(file, 'utf8');
    let after = replaceSection(before, MARKERS.table, renderTable(run.summaries));
    after = replaceSection(after, MARKERS.deviations, renderDeviations());
    if (process.env.UPDATE_CONFORMANCE_README) fs.writeFileSync(file, after);
    else expect(after, 'run with UPDATE_CONFORMANCE_README=1 to update the README').toBe(before);
    expect(renderTable(run.summaries)).not.toContain('❌');
  });
});

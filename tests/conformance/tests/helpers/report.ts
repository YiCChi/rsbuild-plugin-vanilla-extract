// The results table and the list of asserted differences, as they appear in
// tests/conformance/README.md (between marker comments). Rendered from a run, so the
// README states what the suite last verified; the suite fails when they disagree.
import { DEV_DEVIATIONS, EXCEPTIONS, OFFICIAL_FAILS, UPSTREAM_DIFFERENCES } from '../expected';
import type { Deviations } from './compare';
import type { Mode } from './project';
import type { ModeSummary, Summary, UpstreamCheck } from './run';

export const MARKERS = {
  table: ['<!-- results:start -->', '<!-- results:end -->'],
  deviations: ['<!-- deviations:start -->', '<!-- deviations:end -->'],
} as const;

const OFFICIAL_FAILED = '— ¹';
const UPSTREAM_KNOWN = '⚠️ ²';
const EXCEPTION = '⚠️ ³';

/** The deviations a fixture must show in a mode (none in production), without the notes. */
export function expectedDeviations(name: string, mode: Mode): Deviations {
  if (mode === 'production') return {};
  return Object.fromEntries(Object.entries(DEV_DEVIATIONS[name] ?? {}).map(([k, [o, u, kind]]) => [k, [o, u, kind]]));
}

const sorted = (d: Deviations) => JSON.stringify(Object.entries(d).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Our deviations equal the documented ones for the fixture (rule included, note aside). */
export function documented(name: string, mode: Mode, found: Deviations | undefined): boolean {
  return sorted(found ?? {}) === sorted(expectedDeviations(name, mode));
}

/** Every deviation from upstream is one of the documented ones. */
export function documentedSubset(name: string, found: Deviations): boolean {
  const want = DEV_DEVIATIONS[name] ?? {};
  return Object.entries(found).every(([k, [o, u, kind]]) => {
    const w = want[k];
    return w !== undefined && w[0] === o && w[1] === u && w[2] === kind;
  });
}

function namesCell(name: string, m: ModeSummary, mode: Mode): string {
  if (!m.official.ok) return OFFICIAL_FAILED;
  if (!documented(name, mode, m.deviations)) return '❌';
  if (m.names === 'identical') return '✅';
  return m.names === 'renamed' && mode === 'development' ? '⚠️' : '❌';
}

function cssStatusCell(name: string, status: string | undefined, mode: Mode, removed: string[] | undefined): string {
  if (EXCEPTIONS[name]?.oursOnlyCss) {
    return removed?.length && (status === 'identical' || status === 'equivalent') ? EXCEPTION : '❌';
  }
  if (status === 'identical') return '✅';
  if (status === 'equivalent') return '≈';
  if (status === 'renamed' && mode === 'development') return '⚠️';
  return '❌';
}

function cssCell(name: string, m: ModeSummary, mode: Mode): string {
  if (!m.official.ok) return OFFICIAL_FAILED;
  if (!documented(name, mode, m.deviations)) return '❌';
  if (mode === 'development' && !m.cssImports?.identical) return '❌';
  return cssStatusCell(name, m.css, mode, m.removedCss?.css);
}

function rawCell(name: string, m: ModeSummary, mode: Mode): string {
  if (!m.official.ok) return OFFICIAL_FAILED;
  if (!m.rawOk.ours || !m.rawOk.official || !m.rawStats) return '❌';
  const { ours, official } = m.rawStats;
  const extra = m.removedCss?.raw.length ?? 0;
  // As many repeated rules as the official build (the floor run: @vanilla-extract/css repeats
  // a rule it cannot handle in both); the main run also requires none (conformance.test.ts).
  if (ours.duplicates.length !== official.duplicates.length) return '❌';
  if (ours.rules !== official.rules + extra) return '❌';
  return cssStatusCell(name, m.rawCss, mode, m.removedCss?.raw);
}

function jsCell(name: string, m: ModeSummary): string {
  if (!m.official.ok) return OFFICIAL_FAILED;
  const expected = EXCEPTIONS[name]?.js;
  if (expected) return m.js && jsDifferencesMatch(expected, m.js.details) ? EXCEPTION : '❌';
  return m.js?.identical ? '✅' : '❌';
}

/** Each reported JS difference matches one expected pattern, and each pattern is met. */
export function jsDifferencesMatch(expected: RegExp[], details: string[]): boolean {
  return (
    details.length > 0 &&
    details.every((d) => expected.some((re) => re.test(d))) &&
    expected.every((re) => details.some((d) => re.test(d)))
  );
}

const RANK = ['✅', '≈', '⚠️', UPSTREAM_KNOWN, '❌'];

/** One check against upstream's expectations. */
export function upstreamStatus(name: string, c: UpstreamCheck): string {
  const known = UPSTREAM_DIFFERENCES[name]?.[c.what];
  if (known) return JSON.stringify(known.details) === JSON.stringify(c.details) ? UPSTREAM_KNOWN : '❌';
  if (c.status === 'identical') return '✅';
  if (c.status === 'pipeline' || c.status === 'urls') return '≈';
  if (c.status === 'renamed') return documentedSubset(name, c.deviations) ? '⚠️' : '❌';
  return '❌';
}

function upstreamCell(name: string, checks: UpstreamCheck[]): string {
  if (!checks.length) return '—';
  return checks.map((c) => upstreamStatus(name, c)).sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0] as string;
}

function screenshotCell(s: Summary): string {
  const modes = Object.values(s.modes);
  if (modes.some((m) => !m.official.ok)) return OFFICIAL_FAILED;
  const shots = modes.flatMap((m) => Object.values(m.screenshots ?? {}));
  if (!shots.length || shots.some((d) => !d.sameSize)) return '❌';
  if (EXCEPTIONS[s.name]?.screenshot) return shots.every((d) => d.pixels > 0) ? EXCEPTION : '❌';
  return shots.every((d) => d.pixels === 0) ? '✅' : '❌';
}

/** Cells of one row: fixture name first. */
export function row(s: Summary): string[] {
  const p = s.modes.production;
  const d = s.modes.development;
  return [
    `\`${s.name}\``,
    namesCell(s.name, p, 'production'),
    cssCell(s.name, p, 'production'),
    jsCell(s.name, p),
    namesCell(s.name, d, 'development'),
    cssCell(s.name, d, 'development'),
    `${rawCell(s.name, p, 'production')} / ${rawCell(s.name, d, 'development')}`,
    `${upstreamCell(s.name, p.upstreamCss)} / ${upstreamCell(s.name, d.upstreamCss)}`,
    `${upstreamCell(s.name, p.upstreamModule)} / ${upstreamCell(s.name, d.upstreamModule)}`,
    screenshotCell(s),
  ];
}

export const HEADER = [
  'Fixture',
  'Prod names',
  'Prod CSS',
  'Prod JS',
  'Dev names',
  'Dev CSS',
  'Raw CSS (prod / dev)',
  'Upstream CSS (prod / dev)',
  'Upstream exports, imports (prod / dev)',
  'Screenshot',
];

export function renderTable(summaries: Summary[]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const fails = Object.entries(OFFICIAL_FAILS).map(([name, f]) => `\`${name}\`: ${f.why}`);
  // One sentence per reason, with the checks it covers.
  const byWhy = new Map<string, string[]>();
  for (const [name, byCheck] of Object.entries(UPSTREAM_DIFFERENCES))
    for (const [what, d] of Object.entries(byCheck))
      byWhy.set(d.why, [...(byWhy.get(d.why) ?? []), `\`${name}\` (${what})`]);
  const known = [...byWhy].map(([why, where]) => `${where.join(', ')}: ${why}`);
  const exceptions = Object.entries(EXCEPTIONS).map(([name, e]) => `\`${name}\`: ${e.why}`);
  return [
    line(HEADER),
    line(HEADER.map(() => '---')),
    ...summaries.map((s) => line(row(s))),
    '',
    `¹ The official plugin fails to build this fixture on Rsbuild (asserted). ${fails.join(' ')}`,
    '',
    `² Upstream's own expectation differs, and the official plugin on Rsbuild differs from it in the same way (asserted). ${known.join(' ')}`,
    '',
    `³ A deliberate difference from the official plugin (asserted). ${exceptions.join(' ')}`,
  ].join('\n');
}

export function renderDeviations(): string {
  const rows: string[] = [];
  for (const [name, list] of Object.entries(DEV_DEVIATIONS)) {
    for (const [key, [official, ours, kind, note]] of Object.entries(list).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const show = (p: string) => `\`${p ? `${p}__` : ''}${key}\``;
      rows.push(`| \`${name}\` | \`${key}\` | ${show(official)} | ${show(ours)} | ${kind} | ${note} |`);
    }
  }
  const fixtures = Object.keys(DEV_DEVIATIONS).length;
  return [
    `${rows.length} identifiers in ${fixtures} fixtures.`,
    '',
    '| Fixture | Identifier | Official | Ours | Rule | Source |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

/** `text` with the section between `markers` replaced by `content`. */
export function replaceSection(text: string, [start, end]: readonly [string, string], content: string): string {
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  if (a === -1 || b === -1 || b < a) throw new Error(`markers ${start} ... ${end} not found`);
  return `${text.slice(0, a + start.length)}\n${content}\n${text.slice(b)}`;
}

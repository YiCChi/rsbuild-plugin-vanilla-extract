// Comparison of two builds of one fixture: exported values, rendered DOM and CSS.
import { canonicalize, debugFileName, type Ident, normalizeCss } from './css';

/**
 * Debug names this plugin gives differently from the official plugins, by design
 * (docs site, website/docs/en/guide/differences.mdx). Each kind is a rule on the
 * pair of prefixes and on whether an export holds the identifier (as the first class
 * of an exported string, or as an exported CSS variable): this plugin names exactly
 * those. `classify` decides which rule, if any, a pair follows.
 */
export type DeviationKind =
  /**
   * No export holds it (local const, `export default`, a call nested in a composition):
   * the file name only, or VE's own partial debug id (a local recipe's `size_sm`).
   * Official: the variable name Babel saw.
   */
  | 'not-exported'
  /** A key with characters outside `[A-Za-z0-9_-]` (`'1/2'`): replaced by `_` instead of escaped. */
  | 'escaped-key'
  /**
   * An export holds a value VE created without a debug id (a recipe without `base`,
   * a precomposed `sprinkles({...})`): named after the export. Official: the file name only.
   */
  | 'named-by-export'
  /** A value inside an exported array: the index is part of the name. */
  | 'array-index';

const NAME = /[^A-Za-z0-9_-]/;
const escapeRe = (s: string) => s.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&');

export function classify(
  file: string,
  official: string,
  ours: string,
  isVar: boolean,
  exported: boolean,
): DeviationKind | undefined {
  const fileDebug = debugFileName(file);
  if (official === ours) return undefined;
  if (ours === fileDebug && official.startsWith(`${fileDebug}_`)) {
    // Bare file name: this plugin named nothing here. Also when an export holds the class
    // only after an unused composition around it was stripped (a recipe variant given an
    // existing class, `tone: { calm }`): the rename names the composition, not the class.
    return 'not-exported';
  }
  if (exported) {
    if (NAME.test(official) && official.replace(/[^A-Za-z0-9_-]/g, '_') === ours) return 'escaped-key';
    if (new RegExp(`^${escapeRe(official)}(?:_\\d+)+$`).test(ours)) return 'array-index';
    if (!isVar && official === fileDebug && ours.startsWith(`${fileDebug}_`)) return 'named-by-export';
    return undefined;
  }
  if (isVar) return ours === '' && official !== '' ? 'not-exported' : undefined;
  if (!official.startsWith(`${fileDebug}_`)) return undefined;
  // A local recipe's variants keep VE's `<variant>_<value>`; an export's would be completed.
  if (official.endsWith(`_${ours.slice(fileDebug.length + 1)}`)) return 'not-exported';
  return undefined;
}

/** One identifier whose debug prefix differs: `[official, ours, kind]`, keyed by `<hash><count>`. */
export type Deviation = [official: string, ours: string, kind: DeviationKind | 'UNDOCUMENTED'];
export type Deviations = Record<string, Deviation>;

/** Prefix of each identifier key in one build, from its CSS and its JS values; conflicts listed. */
export function prefixes(idents: Ident[]): { map: Map<string, Ident>; conflicts: string[] } {
  const map = new Map<string, Ident>();
  const conflicts: string[] = [];
  for (const id of idents) {
    const seen = map.get(id.key);
    if (!seen) map.set(id.key, id);
    else if (seen.prefix !== id.prefix)
      conflicts.push(`${id.key}: "${seen.prefix}" and "${id.prefix}" in the same build`);
  }
  return { map, conflicts };
}

/**
 * Identifiers named differently by the two builds, with the documented rule each follows.
 * `exported`: keys an export of their own file holds (see `exportedKeys`).
 */
export function deviations(official: Map<string, Ident>, ours: Map<string, Ident>, exported: Set<string>): Deviations {
  const out: Deviations = {};
  for (const [key, o] of [...official].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const u = ours.get(key);
    if (!u || u.prefix === o.prefix) continue;
    const kind = classify(o.file, o.prefix, u.prefix, o.isVar, exported.has(key));
    out[key] = [o.prefix, u.prefix, kind ?? 'UNDOCUMENTED'];
  }
  return out;
}

/**
 * Keys of the identifiers an export of their own file holds: the first class of an
 * exported string (VE puts a composition's own class first) or an exported variable,
 * anywhere in the probe's serialized exports (`{ [file]: { [export]: value } }`).
 */
export function exportedKeys(exports: unknown, hashes: Map<string, string>): Set<string> {
  const keys = new Set<string>();
  const visit = (value: unknown, file: string): void => {
    if (typeof value === 'string') {
      const v = /^var\(--([^,)]+)/.exec(value);
      const first = v ? `--${v[1]}` : (value.trim().split(/\s+/)[0] ?? '').replace(/^"(.*)"$/, '$1');
      for (const id of canonicalize(first, hashes, 'js').idents) if (id.file === file) keys.add(id.key);
    } else if (value && typeof value === 'object') {
      for (const v of Object.values(value)) visit(v, file);
    }
  };
  // `export default` is not named after (docs site, differences page): it does not count.
  if (exports && typeof exports === 'object')
    for (const [file, ns] of Object.entries(exports as Record<string, unknown>))
      for (const [name, v] of Object.entries(ns as Record<string, unknown>)) if (name !== 'default') visit(v, file);
  return keys;
}

export type CssStatus = 'identical' | 'equivalent' | 'renamed' | 'different';

/** `url("x")` and `url(x)` are the same URL; css-loader writes the second when it resolved it. */
export const unquoteUrls = (css: string): string => css.replace(/url\((['"])([^'")]*)\1\)/g, 'url($2)');

/**
 * identical: same bytes. equivalent: same after upstream's normalization (comments,
 * whitespace; rule order kept) and with `url()` quotes dropped. renamed: same once
 * vanilla-extract identifiers are reduced to their hash (only debug prefixes differ).
 * different: anything else.
 */
export async function compareCss(
  a: string,
  b: string,
  hashes: Map<string, string>,
): Promise<{ status: CssStatus; idents: [Ident[], Ident[]] }> {
  const na = unquoteUrls(await normalizeCss(a));
  const nb = unquoteUrls(await normalizeCss(b));
  const ca = canonicalize(na, hashes, 'css');
  const cb = canonicalize(nb, hashes, 'css');
  const status: CssStatus =
    a === b ? 'identical' : na === nb ? 'equivalent' : ca.text === cb.text ? 'renamed' : 'different';
  return { status, idents: [ca.idents, cb.idents] };
}

export type NamesStatus = 'identical' | 'renamed' | 'different';

/** Exported values (probe) and rendered DOM of two builds. */
export function compareNames(
  a: { exports: unknown; body: string },
  b: { exports: unknown; body: string },
  hashes: Map<string, string>,
): { status: NamesStatus; idents: [Ident[], Ident[]] } {
  const text = (x: { exports: unknown; body: string }) => `${JSON.stringify(x.exports, null, 1)}\n${x.body}`;
  const ta = text(a);
  const tb = text(b);
  const ca = canonicalize(ta, hashes, 'js');
  const cb = canonicalize(tb, hashes, 'js');
  const status: NamesStatus = ta === tb ? 'identical' : ca.text === cb.text ? 'renamed' : 'different';
  return { status, idents: [ca.idents, cb.idents] };
}

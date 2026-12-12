// CSS normalization and vanilla-extract identifiers in CSS and JS values.
import hash from '@emotion/hash';
import cssnano from 'cssnano';
import lite from 'cssnano/presets/lite';
import postcss from 'postcss';
import prettier from 'prettier';

/**
 * Upstream's normalization for its CSS snapshots (test-helpers getStylesheet): cssnano's
 * lite preset (comments and whitespace only), then prettier. Upstream uses cssnano 5 with
 * cssnano-preset-lite; here the lite preset of a newer cssnano, which does the same.
 */
export async function normalizeCss(css: string): Promise<string> {
  const { css: minified } = await postcss([cssnano({ preset: lite })]).process(css, { from: undefined });
  return prettier.format(minified, { parser: 'css' });
}

/** File scope hash of each style file (`hash(packageName + filePath)`), hash -> file. */
export function fileHashes(files: string[], packageName: string): Map<string, string> {
  return new Map(files.map((f) => [hash(`${packageName}${f}`), f]));
}

export interface Ident {
  /** `<file hash><ref count>`: the part both plugins agree on. */
  key: string;
  /** Debug prefix before `__`, unescaped ('' for none). */
  prefix: string;
  isVar: boolean;
  file: string;
}

const unescapeCss = (s: string) => s.replace(/\\(.)/g, '$1');

function matcher(hashes: Map<string, string>) {
  const alt = [...hashes.keys()].sort((a, b) => b.length - a.length).join('|');
  const re = new RegExp(`^(?:(.+)__|_)?(${alt})([0-9a-z]+)$`);
  return (run: string): Ident | undefined => {
    const isVar = run.startsWith('--');
    const m = re.exec(isVar ? run.slice(2) : run);
    if (!m) return undefined;
    return { key: `${m[2]}${m[3]}`, prefix: m[1] ?? '', isVar, file: hashes.get(m[2] as string) as string };
  };
}

// Identifier-like runs. CSS: name characters and escapes (`\/`, `\[`, `\.`). JS values
// and the DOM are unescaped, so a run there is anything up to whitespace or the
// punctuation that separates names in VE's strings and in HTML (`var(--a, b)`, quoted
// font names, `class="…"`, `style="--a: 1"`; backslashes: JSON escapes of quotes).
// `/`, `.` and `[]` stay: debug names can hold them (`opacity_1/2`, sprinkles'
// `backgroundOpacity_0.1_mobile`, `[id]_…`); a layer with a parent (`parent.child`)
// is matched on the part after the last dot.
const CSS_RUN = /(?:[A-Za-z0-9_\-[\]]|\\[^\n])+/g;
const JS_RUN = /[^\s,()"'`:;<>={}\\]+/g;

/**
 * Replaces every vanilla-extract identifier of the given files by `⟨key⟩` and returns the
 * identifiers found. Two outputs whose canonical texts are equal differ only in debug
 * prefixes.
 */
export function canonicalize(
  text: string,
  hashes: Map<string, string>,
  kind: 'css' | 'js',
): { text: string; idents: Ident[] } {
  const match = matcher(hashes);
  const idents: Ident[] = [];
  const out = text.replace(kind === 'css' ? CSS_RUN : JS_RUN, (run) => {
    const id = match(kind === 'css' ? unescapeCss(run) : run);
    if (id) {
      idents.push(id);
      return `⟨${id.isVar ? '--' : ''}${id.key}⟩`;
    }
    const dot = kind === 'js' ? run.lastIndexOf('.') : -1;
    const child = dot === -1 ? undefined : match(run.slice(dot + 1));
    if (!child) return run;
    idents.push(child);
    return `${run.slice(0, dot + 1)}⟨${child.key}⟩`;
  });
  return { text: out, idents };
}

/** Same as VE's getDebugFileName (1.21.2). */
export function debugFileName(filePath: string): string {
  const end = filePath.lastIndexOf('.css');
  if (end === -1) return '';
  const slash = filePath.lastIndexOf('/', end);
  const file = filePath.slice(slash + 1, end);
  if (slash === -1) return file;
  const dir = filePath.slice(filePath.lastIndexOf('/', slash - 1) + 1, slash);
  return (file !== 'index' ? file : dir).replace(/\./g, '_');
}

/** Top-level nodes (rules, at-rules) of normalized CSS, as text. */
export function topLevelNodes(normalized: string): string[] {
  return postcss.parse(normalized).nodes.map((n) => n.toString().trim());
}

export interface RuleStats {
  /** Style rules (selector + declarations), at any depth. */
  rules: number;
  /** Rules whose at-rule context, selector and declarations all repeat an earlier rule. */
  duplicates: string[];
}

/** Rule count and repeated rules: CSS emitted twice shows here even when a minifier would merge it. */
export function ruleStats(css: string): RuleStats {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  let rules = 0;
  postcss.parse(css).walkRules((rule) => {
    rules++;
    const context: string[] = [];
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
      if (p.type === 'atrule') context.unshift(`@${(p as postcss.AtRule).name} ${(p as postcss.AtRule).params}`);
    }
    const body = rule.nodes.map((n) => n.toString().trim()).join(';');
    const key = `${context.join(' ')} ${rule.selector} {${body}}`;
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  });
  return { rules, duplicates };
}

/** `url()` targets in CSS that are not data URIs. */
export function cssUrls(css: string): string[] {
  return [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)]
    .map((m) => m[2] as string)
    .filter((u) => !u.startsWith('data:'));
}

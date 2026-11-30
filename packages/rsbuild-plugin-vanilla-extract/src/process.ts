// The pure part of the main loader: from what the eval layer collected to
// renamed per-scope CSS and the unused-composition filter. No Rspack here, so
// the unit tests drive this exact code.
import type { Adapter, FileScope } from '@vanilla-extract/css';
import type { transformCss as TransformCss } from '@vanilla-extract/css/transformCss';

import { escapeRegExp } from './paths';
import { buildRenameMap, createStringRenamer, mapDeep, type RegistryEntry } from './rename';
import type { IdentifierOption } from './types';

type TransformCssParams = Parameters<typeof TransformCss>[0];
export type CssObj = TransformCssParams['cssObjs'][number];
export type Composition = TransformCssParams['composedClassLists'][number];

export interface Collector {
  css: Array<{ css: CssObj; fileScope: FileScope }>;
  localClassNames: string[];
  composed: Composition[];
  used: string[];
  /**
   * CSS files imported by compiled output of another integration that the evaluation ran
   * (a library's `x.css.js`), with the number of CSS objects collected before.
   */
  compiled?: Array<{ at: number; files: string[] }>;
}

/** What `runtime/entry.js?ve-entry` exports after evaluating a style file in the eval layer. */
export interface EvalResult {
  collector: Collector;
  registry: RegistryEntry[];
  exportsNs: Record<string, unknown>;
}

/** The parts of `@vanilla-extract/css` the Node side needs, from the same instance as the eval layer. */
export interface VanillaCssApi {
  transformCss: typeof TransformCss;
  setAdapter: (adapter: Adapter) => void;
  removeAdapter: () => void;
}

export interface ProcessOptions {
  result: EvalResult;
  identifiers: IdentifierOption;
  packageName: string;
  ve: VanillaCssApi;
  /** Extra rewrite of CSS strings (after the rename), e.g. asset markers to relative url()s. */
  rewriteCss?: (s: string, fileScope: FileScope) => string;
}

export interface ProcessedScope {
  fileScope: FileScope;
  css: string;
  /** Index of the scope's first CSS object in the collector (its place in the cascade). */
  at: number;
}

export interface Processed {
  /** Debug rename (identity unless identifiers === 'debug'). */
  rename: (s: string) => string;
  /** CSS per file scope, in first-seen order. */
  scopes: ProcessedScope[];
  /** Matches composition-only class names that no selector uses (followed by whitespace). */
  unusedCompositionRegex: RegExp | null;
}

/** Identity of a file scope, as used to group CSS. */
export const scopeKey = (fileScope: FileScope): string => `${fileScope.filePath}$$$${fileScope.packageName ?? ''}`;

export function processEvalResult({ result, identifiers, packageName, ve, rewriteCss }: ProcessOptions): Processed {
  const { collector, registry } = result;
  // Debug names (design §3): rename on structured data, before transformCss escapes anything.
  const rename =
    identifiers === 'debug' ? createStringRenamer(buildRenameMap(registry, packageName)) : (s: string) => s;

  const byScope = new Map<string, { fileScope: FileScope; cssObjs: CssObj[]; at: number }>();
  for (const [at, { css, fileScope }] of collector.css.entries()) {
    const k = scopeKey(fileScope);
    let group = byScope.get(k);
    if (!group) {
      group = { fileScope, cssObjs: [], at };
      byScope.set(k, group);
    }
    group.cssObjs.push(css);
  }
  const localClassNames = collector.localClassNames.map(rename);
  const composedClassLists = collector.composed.map((c) => ({
    identifier: rename(c.identifier),
    classList: rename(c.classList),
  }));
  const used = new Set(collector.used.map(rename));

  // transformCss reports compositions used in selectors through markCompositionUsed.
  // It runs for every environment (also when no CSS is emitted), so the exported
  // class strings are the same for web and node builds.
  const scopes: ProcessedScope[] = [];
  ve.setAdapter({
    appendCss() {},
    registerClassName() {},
    registerComposition() {},
    markCompositionUsed: (identifier) => {
      used.add(identifier);
    },
    onEndFileScope() {},
    getIdentOption: () => identifiers,
  });
  try {
    for (const { fileScope, cssObjs, at } of byScope.values()) {
      const fix = rewriteCss ? (s: string) => rewriteCss(rename(s), fileScope) : rename;
      const css = ve
        .transformCss({ localClassNames, composedClassLists, cssObjs: cssObjs.map((o) => mapDeep(o, fix)) })
        .join('\n');
      scopes.push({ fileScope, css, at });
    }
  } finally {
    ve.removeAdapter();
  }

  const unused = composedClassLists.filter((c) => !used.has(c.identifier)).map((c) => c.identifier);
  const escaped = unused.map(escapeRegExp);
  const unusedCompositionRegex = escaped.length ? new RegExp(`(${escaped.join('|')})\\s`, 'g') : null;
  return { rename, scopes, unusedCompositionRegex };
}

/**
 * The CSS a style module imports, in cascade order: its scopes, and the CSS files of
 * compiled output the evaluation ran (`Collector.compiled`) where they were imported,
 * before the scopes collected after them. Each file once, at its first place.
 */
export function inCascade<S extends { at: number }>(scopes: S[], compiled: Collector['compiled']): Array<S | string> {
  const notes = compiled ?? [];
  const out: Array<S | string> = [];
  const seen = new Set<string>();
  let next = 0;
  const filesUpTo = (at: number) => {
    for (let note = notes[next]; note && note.at <= at; note = notes[++next]) {
      for (const f of note.files) {
        if (seen.has(f)) continue;
        seen.add(f);
        out.push(f);
      }
    }
  };
  for (const scope of scopes) {
    filesUpTo(scope.at);
    out.push(scope);
  }
  filesUpTo(Number.POSITIVE_INFINITY);
  return out;
}

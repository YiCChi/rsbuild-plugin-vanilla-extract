// Runs vanilla-extract style definitions in Node through the plugin's own code:
// the runtime collector and registry (src/runtime/*.js), then processEvalResult
// and serializeVanillaModule exactly as the main loader calls them. What the
// loader adds on top (importModule, CSS imports, asset imports) is covered by
// the build tests in tests/build.test.ts.
import type { FileScope } from '@vanilla-extract/css';
import * as adapter from '@vanilla-extract/css/adapter';
import { endFileScope, setFileScope } from '@vanilla-extract/css/fileScope';
import { transformCss } from '@vanilla-extract/css/transformCss';

import { declaredExportNames, exportLocalNames } from '../../src/file-scope';
import { type Collector, processEvalResult } from '../../src/process';
import type { RegistryEntry } from '../../src/rename';
import { createCollector } from '../../src/runtime/collector.js';
import { register, registry } from '../../src/runtime/registry.js';
import { serializeVanillaModule } from '../../src/serialize';
import type { IdentifierOption } from '../../src/types';

/**
 * The exports of an evaluated style file. The tests index into them freely (nested
 * vars, recipe configs), so the values are left untyped.
 */
// rslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic module exports, the single escape hatch of the tests.
export type ModuleExports = Record<string, any>;

export interface StyleFile {
  filePath: string;
  /**
   * Evaluated inside the file scope; the returned object stands in for the module namespace.
   * Receives the namespaces of the files evaluated before it (its "imports").
   */
  define: (imports: Record<string, ModuleExports>) => Record<string, unknown>;
  /** Source text, read for its declared export names (as the scoped loader does). */
  source?: string;
  /** Explicit declared names; overrides `source`. */
  declared?: string[];
}

export interface Evaluated {
  registry: RegistryEntry[];
  collector: Collector;
  /** Namespace of each file, by file path. */
  ns: Record<string, ModuleExports>;
  rename: (s: string) => string;
  /** CSS of all file scopes, as the main loader would emit it. */
  css: string;
  scopes: Array<{ fileScope: FileScope; css: string }>;
  /** The generated JS module for the last file, without CSS imports. */
  code: string;
}

export interface EvaluateOptions {
  /** `'debug'` (default) or `'short'`. With `rename: false`, plain vanilla-extract output. */
  identifiers?: IdentifierOption;
  rename?: boolean;
}

const ve = { transformCss, setAdapter: adapter.setAdapter, removeAdapter: adapter.removeAdapter };

/** Evaluate one or more style files (in order, like an import graph). */
export function evaluate(files: StyleFile[], packageName = '', options: EvaluateOptions = {}): Evaluated {
  const identifiers = options.identifiers ?? 'debug';
  const { collector, adapter: collecting } = createCollector(() => identifiers);
  registry.length = 0;
  const ns: Record<string, ModuleExports> = {};
  adapter.setAdapter(collecting);
  try {
    for (const file of files) {
      setFileScope(file.filePath, packageName);
      try {
        ns[file.filePath] = file.define(ns);
      } finally {
        endFileScope();
      }
      const declared = file.declared ?? (file.source ? declaredExportNames(file.source) : []);
      const locals = file.source ? exportLocalNames(file.source) : {};
      register(file.filePath, declared, locals, ns[file.filePath] as Record<string, unknown>);
    }
  } finally {
    adapter.removeAdapter();
  }
  const entries = [...registry];
  const last = files.at(-1)?.filePath ?? '';
  const processed = processEvalResult({
    result: { collector, registry: entries, exportsNs: ns[last] ?? {} },
    // `rename: false` keeps VE's own names: process them as 'short' would (no rename).
    identifiers: options.rename === false && identifiers === 'debug' ? 'short' : identifiers,
    packageName,
    ve,
  });
  const code = serializeVanillaModule([], ns[last] ?? {}, {
    rename: processed.rename,
    unusedCompositionRegex: processed.unusedCompositionRegex,
  });
  return {
    registry: entries,
    collector,
    ns,
    rename: processed.rename,
    css: processed.scopes.map((s) => s.css).join('\n'),
    scopes: processed.scopes,
    code,
  };
}

/** The first class token of a class string (composed or not). */
export const own = (value: unknown): string => String(value).trim().split(/\s+/)[0] ?? '';

/** The custom property name inside `var(--name)`. */
export const varName = (value: unknown): string => /^var\(--([^,)]+)/.exec(String(value))?.[1] ?? '';

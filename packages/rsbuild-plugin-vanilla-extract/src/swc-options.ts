// SWC options of the eval layer. Modules there run in Node at build time, so they are
// compiled for Node (ES2022, no helpers to import), without the user's SWC plugins and
// without client transforms (React Refresh, development JSX). What decides how the source
// is read and what it means is taken from Rsbuild's own SWC options of the environment:
// the parser settings, the decorator semantics (`source.decorators`, `tools.swc`), class
// field semantics, JSX runtime, import attributes. Without them, a token file with
// decorators that the app compiles would fail to parse in the eval layer, or run with
// other decorator semantics.
import type { Rspack } from '@rsbuild/core';

type Options = Record<string, unknown>;

const isObject = (v: unknown): v is Options => !!v && typeof v === 'object' && !Array.isArray(v);

/** The eval layer's own options, before anything is inherited. */
export const baseEvalSwcOptions = (): Options => ({
  detectSyntax: 'auto',
  isModule: 'unknown',
  jsc: { target: 'es2022' },
});

/** Settings of `jsc.transform` that change what the code means, not how it is optimized or for which client. */
const TRANSFORM_KEYS = [
  'legacyDecorator',
  'decoratorMetadata',
  'decoratorVersion',
  'useDefineForClassFields',
  'verbatimModuleSyntax',
];
/** Settings of `jsc.transform.react` that change what JSX compiles to (no refresh, no development mode). */
const REACT_KEYS = ['runtime', 'importSource', 'pragma', 'pragmaFrag', 'throwIfNamespace'];
/** Settings of `jsc.experimental` about import attributes. */
const EXPERIMENTAL_KEYS = ['keepImportAttributes', 'emitAssertForImportAttributes'];

const pick = (from: unknown, keys: string[]): Options => {
  const out: Options = {};
  if (!isObject(from)) return out;
  for (const k of keys) if (from[k] !== undefined) out[k] = from[k];
  return out;
};

/**
 * The options of the first `builtin:swc-loader` in `rules` outside the rules `skip` holds for
 * (the plugin's own rules): Rsbuild's JS rule, which comes first.
 */
export function findSwcOptions(
  rules: Rspack.RuleSetRules | undefined,
  skip: (rule: object) => boolean,
): Options | undefined {
  const visitUse = (use: unknown): Options | undefined => {
    for (const u of Array.isArray(use) ? use : [use]) {
      if (!isObject(u) || u.loader !== 'builtin:swc-loader') continue;
      return isObject(u.options) ? u.options : {};
    }
    return undefined;
  };
  const visit = (list: unknown): Options | undefined => {
    if (!Array.isArray(list)) return undefined;
    for (const rule of list) {
      if (!isObject(rule) || skip(rule)) continue;
      const found =
        visitUse(rule.use) ??
        (rule.loader === 'builtin:swc-loader' ? (isObject(rule.options) ? rule.options : {}) : undefined) ??
        visit(rule.oneOf) ??
        visit(rule.rules);
      if (found) return found;
    }
    return undefined;
  };
  return visit(rules);
}

/** Copies the parser-relevant settings of `from` (Rsbuild's SWC options) into `target` (the eval layer's). */
export function inheritSwcOptions(target: Options, from: Options | undefined): void {
  if (!from) return;
  const jsc = isObject(from.jsc) ? from.jsc : {};
  const own = (isObject(target.jsc) ? target.jsc : {}) as Options;
  const transform = pick(jsc.transform, TRANSFORM_KEYS);
  const react = pick(isObject(jsc.transform) ? jsc.transform.react : undefined, REACT_KEYS);
  if (Object.keys(react).length) transform.react = { ...react, refresh: false, development: false };
  const experimental = pick(jsc.experimental, EXPERIMENTAL_KEYS);
  target.jsc = {
    ...own,
    ...(isObject(jsc.parser) ? { parser: { ...jsc.parser } } : {}),
    ...(Object.keys(transform).length ? { transform } : {}),
    ...(Object.keys(experimental).length ? { experimental } : {}),
  };
  // `detectSyntax: 'auto'` stays: the layer reads .ts and .js files alike.
}

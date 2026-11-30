import type { Rspack } from '@rsbuild/core';

export interface LoaderUse {
  loader: string;
  options: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function* usesOf(use: unknown): Generator<LoaderUse> {
  if (Array.isArray(use)) {
    for (const item of use) yield* usesOf(item);
    return;
  }
  if (isRecord(use) && typeof use.loader === 'string') {
    yield { loader: use.loader, options: use.options };
  }
}

/**
 * Yields `{ loader, options }` for every loader entry in `rules`, keeping original
 * object references (so callers may inspect or mutate `options` in place). Rules where
 * `skip(rule)` holds are skipped along with their descendants (`oneOf`, `rules`).
 */
export function* loadersOf(
  rules: Rspack.RuleSetRules | undefined,
  skip?: (rule: object) => boolean,
): Generator<LoaderUse> {
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    if (!isRecord(rule) || skip?.(rule)) continue;
    yield* usesOf(rule.use);
    if (typeof rule.loader === 'string') {
      yield { loader: rule.loader, options: rule.options };
    }
    if (Array.isArray(rule.oneOf)) yield* loadersOf(rule.oneOf as Rspack.RuleSetRules, skip);
    if (Array.isArray(rule.rules)) yield* loadersOf(rule.rules as Rspack.RuleSetRules, skip);
  }
}

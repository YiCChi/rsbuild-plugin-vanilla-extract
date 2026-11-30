import { describe, expect, test } from '@rstest/core';

import { assertEvalResult } from '../src/evaluate';
import { createCollector } from '../src/runtime/collector.js';

describe('the result of an evaluation', () => {
  test('the exports of the entry the runtime rule compiled', () => {
    const result = { collector: createCollector(() => 'short').collector, registry: [], exportsNs: {} };
    expect(() => assertEvalResult(result, 'src/a.css.ts')).not.toThrow();
  });

  test.each([
    ['the placeholder entry (an empty namespace)', Object.create(null)],
    ['nothing', undefined],
    ['no registry', { collector: {}, exportsNs: {} }],
  ])('%s: a named error with the reason', (_label, result) => {
    expect(() => assertEvalResult(result, 'src/a.css.ts')).toThrow(
      expect.objectContaining({
        name: 'RuntimeRuleNotAppliedError',
        message: expect.stringContaining(
          "src/a.css.ts was evaluated without the plugin's runtime rule: runtime/entry.js was not compiled by it.",
        ),
      }),
    );
  });
});

// Runs in every project (node, jsdom, happy-dom).
import { expect, test } from '@rstest/core';

import { button, label } from '../src/button.css';
import { themeClass, vars } from '../src/theme.css';

test('style files export real class names', () => {
  // Rstest builds in development mode: debug identifiers, named after the exports.
  expect(label).toMatch(/^button_label__\w+$/);
  expect(themeClass).toMatch(/^theme_themeClass__\w+$/);
  expect(vars.color.brand).toMatch(/^var\(--color-brand__\w+\)$/);
  const [base, size] = button({ size: 'lg' }).split(' ');
  expect(base).toMatch(/^button_button__\w+$/);
  expect(size).toMatch(/^button_button_size_lg__\w+$/);
  expect(button.classNames.variants.size.sm).toMatch(/^button_button_size_sm__\w+$/);
  // Not an identity proxy (jest-transform style mocks return the key).
  expect(label).not.toBe('label');
  expect(typeof button).toBe('function');
});

// DOM projects only (jsdom, happy-dom): what reaches the document.
import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@rstest/core';

import { render } from '../src/render';

test('rendered markup carries the class names', () => {
  const el = render(document.body);
  expect(el.className).toMatch(/^button_button__\w+ button_button_size_lg__\w+$/);
  expect(el.querySelector('span')?.className).toMatch(/^button_label__\w+$/);
});

// Not asserted here: what Rstest does with the CSS of style files in a DOM environment.
// The integration test reads the report.
test('report the CSS the document holds', () => {
  const el = render(document.body);
  const report = {
    userAgent: navigator.userAgent,
    styles: [...document.querySelectorAll('style')].map((s) => s.textContent ?? ''),
    links: document.querySelectorAll('link[rel="stylesheet"]').length,
    color: getComputedStyle(el).color,
    className: el.className,
  };
  const dir = process.env.VE_REPORT_DIR;
  if (dir) {
    const name = process.env.VE_PROJECT as string;
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(report, null, 2));
  }
});

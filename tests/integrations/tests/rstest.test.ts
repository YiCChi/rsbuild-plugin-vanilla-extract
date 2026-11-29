// Rstest: a project whose rstest.config registers the plugin. Its own tests (in the
// fixture) import style files in node, jsdom and happy-dom projects and assert real
// class names; the DOM projects report what reached the document, checked here.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { BIN, cleanup, makeFixture, type RunResult, run } from './helpers/fixture';

afterAll(cleanup);

interface DomReport {
  userAgent: string;
  styles: string[];
  links: number;
  color: string;
  className: string;
}

let dir: string;
let reports: string;
let r: RunResult;

beforeAll(async () => {
  dir = makeFixture('rstest-project', {
    packages: [
      '@rstest/core',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      'jsdom',
      'happy-dom',
    ],
  });
  reports = path.join(dir, '.reports');
  fs.mkdirSync(reports);
  r = await run(BIN.rstest(), ['run', '--reporter', 'verbose'], dir, { VE_REPORT_DIR: reports });
  console.log(`[rstest] fixture run ${r.seconds}s`);
});

const report = (name: string): DomReport => JSON.parse(fs.readFileSync(path.join(reports, `${name}.json`), 'utf8'));

test('the fixture’s tests pass in every environment', () => {
  if (!r.ok) console.log(r.log);
  expect(r.ok).toBe(true);
  // 5 projects run classes.test.ts; the 4 DOM projects also run render.dom.ts (2 tests).
  expect(r.log).toMatch(/Tests\s+13 passed/);
  for (const project of ['node', 'jsdom', 'happy-dom', 'jsdom-css', 'happy-dom-css'])
    expect(r.log).toMatch(new RegExp(`✓ \\[${project}\\] tests[\\\\/]classes\\.test\\.ts`));
});

test('the DOM projects render the same class names', () => {
  const names = ['jsdom', 'happy-dom', 'jsdom-css', 'happy-dom-css'].map((n) => report(n).className);
  expect(names[0]).toMatch(/^button_button__\w+ button_button_size_lg__\w+$/);
  expect(new Set(names).size).toBe(1);
});

test('by default no CSS reaches the document (Rstest builds for target node)', () => {
  for (const name of ['jsdom', 'happy-dom']) {
    const rep = report(name);
    expect(rep.styles).toEqual([]);
    expect(rep.links).toBe(0);
    expect(rep.color).not.toBe('rgb(255, 105, 180)');
  }
});

test('with output.emitCss + injectStyles, the theme, global and recipe CSS is in the document', () => {
  for (const name of ['jsdom-css', 'happy-dom-css']) {
    const rep = report(name);
    const css = rep.styles.join('\n');
    const [base, lg] = rep.className.split(' ') as [string, string];
    expect(css).toMatch(/\.theme_themeClass__\w+ \{\s*--color-brand__\w+: #ff69b4;/);
    expect(css).toMatch(/body \{\s*margin: 7px;/);
    expect(css).toContain(`.${base} {`);
    expect(css).toMatch(new RegExp(`\\.${lg} \\{\\s*font-size: 20px;`));
    // The computed color: resolved (happy-dom: #ff69b4), or, where the DOM implementation
    // does not resolve custom properties (jsdom 28), the theme variable the CSS defines.
    const variable = /^var\((--[\w-]+)\)$/.exec(rep.color)?.[1];
    if (variable) expect(css).toContain(`${variable}: #ff69b4;`);
    else expect(['rgb(255, 105, 180)', '#ff69b4']).toContain(rep.color);
  }
});

test('the plugin at the top level of rstest.config (no projects)', async () => {
  const root = await run(BIN.rstest(), ['run', '--reporter', 'verbose', '-c', 'rstest.root.config.mjs'], dir);
  if (!root.ok) console.log(root.log);
  expect(root.ok).toBe(true);
  expect(root.log).toMatch(/Tests\s+1 passed/);
});

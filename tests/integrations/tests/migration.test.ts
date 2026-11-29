// The migration guide's example (docs/migration.md shows both config files verbatim,
// docs.test.ts checks that): one React app, built with the configuration Rsbuild's
// CSS-in-JS guide gives for @vanilla-extract/webpack-plugin (`rsbuild.webpack-plugin.config.ts`)
// and with this plugin (`rsbuild.config.ts`). Production class names, rendered markup,
// computed styles and CSS rules must be the same; development class names differ only
// in the debug names docs/differences.md lists.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { closeBrowser, getBrowser, launchError, serveStatic } from './helpers/browser';
import { BIN, cleanup, makeFixture, type RunResult, readAll, run } from './helpers/fixture';

const PACKAGES = [
  '@rsbuild/core',
  '@rsbuild/plugin-react',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  '@vanilla-extract/webpack-plugin',
  'webpack',
  'rsbuild-plugin-vanilla-extract',
  'react',
  'react-dom',
];
const BEFORE = 'rsbuild.webpack-plugin.config.ts';
const AFTER = 'rsbuild.config.ts';

afterAll(async () => {
  await closeBrowser();
  cleanup();
});

interface Build {
  dir: string;
  out: string;
  r: RunResult;
}

/** Build the fixture with one of the two configs, in a copy of its own. */
async function build(config: string, mode: 'production' | 'development'): Promise<Build> {
  const dir = makeFixture('migration', { packages: PACKAGES });
  const out = path.join(dir, 'dist');
  const args = ['build', '-c', config, ...(mode === 'development' ? ['--mode', 'development'] : [])];
  return { dir, out, r: await run(BIN.rsbuild(), args, dir) };
}

/** The rules of a CSS text, one string each, sorted (chunking may order files differently). */
const rules = (css: string): string[] =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((r) => r.trim())
    .filter(Boolean)
    .sort();

interface Rendered {
  errors: string[];
  html: string;
  styles: Record<string, Record<string, string>>;
}

const PROPS = ['color', 'padding-top', 'background-color', 'background-image', 'border-top-style', 'margin-top'];

async function render(out: string): Promise<Rendered> {
  const server = await serveStatic(out);
  const page = await (await getBrowser()).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  try {
    await page.goto(server.url, { waitUntil: 'load' });
    await page.waitForSelector('[data-testid="app"]');
    const { html, styles } = await page.evaluate((props) => {
      const styles: Record<string, Record<string, string>> = {};
      for (const el of [document.body, ...document.querySelectorAll('[data-testid]')]) {
        const cs = getComputedStyle(el);
        styles[el.getAttribute('data-testid') ?? 'body'] = Object.fromEntries(
          props.map((p) => [p, cs.getPropertyValue(p)]),
        );
      }
      return { html: (document.getElementById('root') as HTMLElement).innerHTML, styles };
    }, PROPS);
    return { errors, html, styles };
  } finally {
    await page.close();
    await server.close();
  }
}

describe('production', () => {
  let before: Build;
  let after: Build;

  beforeAll(async () => {
    [before, after] = await Promise.all([build(BEFORE, 'production'), build(AFTER, 'production')]);
    console.log(`[migration] webpack plugin ${before.r.seconds}s, this plugin ${after.r.seconds}s`);
  });

  test('both configurations build', () => {
    if (!before.r.ok) console.log(before.r.log);
    if (!after.r.ok) console.log(after.r.log);
    expect(before.r.ok).toBe(true);
    expect(after.r.ok).toBe(true);
  });

  test('the same CSS rules (short class names, theme variables, the inlined asset)', () => {
    const a = rules(readAll(before.out, '.css'));
    const b = rules(readAll(after.out, '.css'));
    expect(b.length).toBeGreaterThan(5);
    expect(b).toEqual(a);
    expect(b.join('\n')).toMatch(/background-image:url\("?data:image\/svg\+xml/);
  });

  test.skipIf(Boolean(launchError))('the same markup and computed styles in Chromium', async () => {
    const [a, b] = [await render(before.out), await render(after.out)];
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    expect(b.html).toBe(a.html);
    expect(b.html).toMatch(/<main class="_?[0-9a-z]+ _?[0-9a-z]+" data-testid="app">/);
    expect(b.styles).toEqual(a.styles);
    expect(b.styles.button?.['background-color']).toBe('rgb(124, 58, 237)');
    expect(b.styles.body?.['margin-top']).toBe('0px');
  });
});

describe('development', () => {
  test('class names differ only in debug names: here, none (every style is exported)', async () => {
    const [before, after] = await Promise.all([build(BEFORE, 'development'), build(AFTER, 'development')]);
    expect(before.r.ok).toBe(true);
    expect(after.r.ok).toBe(true);
    const names = (out: string) =>
      [...new Set(readAll(out, '.css').match(/\.[A-Za-z_][\w-]*__[0-9a-z]+/g) ?? [])].sort();
    const a = names(before.out);
    expect(a).toEqual(expect.arrayContaining([expect.stringMatching(/^\.theme_themeClass__/)]));
    expect(a).toEqual(expect.arrayContaining([expect.stringMatching(/^\.app_button_size_sm__/)]));
    expect(names(after.out)).toEqual(a);
    expect(fs.existsSync(path.join(after.out, 'index.html'))).toBe(true);
  });
});

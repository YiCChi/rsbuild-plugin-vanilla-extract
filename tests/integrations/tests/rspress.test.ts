// Rspress v2: a docs site with a custom MDX component and a theme Layout slot, both
// styled with .css.ts. `rspress build` renders every page (SSG, a node environment)
// and builds the client (web): the class names in the HTML must be the client's, and
// the CSS must hold their rules.
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { closeBrowser, launchError, probe, serveStatic } from './helpers/browser';
import {
  BIN,
  cleanup,
  freePort,
  makeFixture,
  type RunResult,
  read,
  readAll,
  ruleOf,
  run,
  type Server,
  startServer,
} from './helpers/fixture';

const PACKAGES = [
  '@rspress/core',
  'rsbuild-plugin-vanilla-extract',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  'react',
  'react-dom',
  '@types/react',
];

let dev: Server | undefined;
afterAll(async () => {
  await dev?.stop();
  await closeBrowser();
  cleanup();
});

/** Classes of the element with `data-testid` in `html`. */
const classOf = (html: string, testId: string): string[] =>
  (new RegExp(`<\\w+ class="([^"]+)" data-testid="${testId}"`).exec(html)?.[1] ?? '').split(' ').filter(Boolean);

describe('rspress build (SSG)', () => {
  let dir: string;
  let out: string;
  let r: RunResult;

  beforeAll(async () => {
    dir = makeFixture('rspress-site', { packages: PACKAGES });
    out = path.join(dir, 'doc_build');
    r = await run(BIN.rspress(), ['build'], dir);
    console.log(`[rspress] build ${r.seconds}s`);
  });

  test('builds the client and renders the pages', () => {
    if (!r.ok) console.log(r.log);
    expect(r.ok).toBe(true);
    expect(r.log).toMatch(/Pages rendered/);
    expect(r.log).not.toMatch(/\berror\b/i);
  });

  test('SSG HTML carries the class names of the client bundle', () => {
    const js = readAll(path.join(out, 'static/js'), '.js');
    const home = read(out, 'index.html');
    const guide = read(out, 'guide/start.html');
    const homeBadge = classOf(home, 'badge');
    const guideBadge = classOf(guide, 'badge');
    const footer = classOf(home, 've-footer');
    expect(homeBadge).toHaveLength(2);
    expect(guideBadge).toHaveLength(2);
    expect(footer).toHaveLength(2);
    // Same recipe base, different variant.
    expect(guideBadge[0]).toBe(homeBadge[0]);
    expect(guideBadge[1]).not.toBe(homeBadge[1]);
    expect(classOf(guide, 've-footer')).toEqual(footer);
    for (const cls of [...homeBadge, guideBadge[1] as string, ...footer]) {
      expect(cls).toMatch(/^_?[a-z0-9]+$/);
      expect(js).toContain(JSON.stringify(cls));
    }
  });

  test('the CSS holds the rules of those classes, linked from the pages', () => {
    const css = readAll(path.join(out, 'static/css'), '.css');
    const home = read(out, 'index.html');
    const [base, info] = classOf(home, 'badge') as [string, string];
    const [themeCls, footerCls] = classOf(home, 've-footer') as [string, string];
    expect(ruleOf(css, base)).toMatch(/color:var\(--\w+\);.*font-weight:600/);
    expect(ruleOf(css, info)).toBe('background-color:#dbeafe;');
    expect(ruleOf(css, themeCls)).toMatch(/^--\w+:#7c3aed;$/);
    expect(css).toMatch(/:root \{\s*--\w+: #7c3aed;\s*\}/);
    expect(ruleOf(css, footerCls)).toMatch(/border-top:1px solid var\(--\w+\)/);
    expect(css).toContain(`.${footerCls} a {`);
    // The badge dot: an SVG asset (url()) and a Node builtin (path.posix.join) at build time.
    const dot = /<span class="(_?[0-9a-z]+)"><\/span>/.exec(home)?.[1] as string;
    expect(ruleOf(css, dot)).toMatch(/background-image:url\([^)]+\)/);
    expect(css).toMatch(new RegExp(`\\.${dot}:+after \\{\\s*content: "badge/dot";`));
    // The footer (theme Layout) CSS is in a stylesheet the HTML links; the badge CSS
    // comes with its route chunk.
    const linked = [...home.matchAll(/<link href="\/([^"]+\.css)" rel="stylesheet">/g)].map((m) =>
      read(out, m[1] as string),
    );
    expect(linked.some((c) => ruleOf(c, footerCls))).toBe(true);
  });

  test.skipIf(Boolean(launchError))('the hydrated page renders with the styles', async () => {
    const server = await serveStatic(out);
    try {
      for (const [url, bg] of [
        ['/', 'rgb(219, 234, 254)'],
        ['/guide/start', 'rgb(254, 243, 199)'],
      ] as const) {
        const { errors, elements } = await probe(`${server.url}${url}`, '[data-testid="badge"]', {
          '[data-testid="badge"]': ['color', 'background-color', 'font-weight'],
          '[data-testid="ve-footer"]': ['border-top-color', 'padding-top'],
          '[data-testid="ve-footer"] a': ['color'],
          '[data-testid="badge"] > span': ['background-image'],
        });
        expect(errors).toEqual([]);
        expect(elements['[data-testid="badge"]']?.style).toEqual({
          color: 'rgb(124, 58, 237)',
          'background-color': bg,
          'font-weight': '600',
        });
        expect(elements['[data-testid="ve-footer"]']?.style).toEqual({
          'border-top-color': 'rgb(124, 58, 237)',
          'padding-top': '16px',
        });
        expect(elements['[data-testid="ve-footer"] a']?.style).toEqual({ color: 'rgb(124, 58, 237)' });
        expect(elements['[data-testid="badge"] > span']?.style['background-image']).toMatch(/^url\(/);
      }
    } finally {
      await server.close();
    }
  });
});

describe.skipIf(Boolean(launchError))('rspress dev', () => {
  test('the dev server renders the page with debug class names and their styles', async () => {
    const dir = makeFixture('rspress-site', { packages: PACKAGES });
    const port = await freePort();
    dev = startServer(BIN.rspress(), ['dev', '--port', String(port), '--host', '127.0.0.1'], dir);
    expect(await dev.waitFor(/ready\s+built in/)).toBe(true);
    const { errors, elements } = await probe(`http://127.0.0.1:${port}/`, '[data-testid="badge"]', {
      '[data-testid="badge"]': ['background-color'],
      '[data-testid="ve-footer"]': ['border-top-color'],
    });
    expect(errors).toEqual([]);
    expect(elements['[data-testid="badge"]']?.className).toMatch(/^badge_badge__\w+ badge_badge_tone_info__\w+$/);
    expect(elements['[data-testid="badge"]']?.style).toEqual({ 'background-color': 'rgb(219, 234, 254)' });
    expect(elements['[data-testid="ve-footer"]']?.className).toMatch(/^footer_footerTheme__\w+ footer_footer__\w+$/);
    expect(elements['[data-testid="ve-footer"]']?.style).toEqual({ 'border-top-color': 'rgb(124, 58, 237)' });
    await dev.stop();
    dev = undefined;
  });
});

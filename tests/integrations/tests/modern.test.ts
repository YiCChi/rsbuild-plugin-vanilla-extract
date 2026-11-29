// Modern.js 3 (Rsbuild 2 underneath): the plugin in `builderPlugins`, with SSR. The
// server bundle (node, no CSS) and the client bundle must agree on the class names; the
// server-rendered HTML carries them and links the CSS that holds their rules.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { closeBrowser, launchError, probe } from './helpers/browser';
import {
  BIN,
  cleanup,
  freePort,
  makeFixture,
  type RunResult,
  readAll,
  ruleOf,
  run,
  type Server,
  startServer,
} from './helpers/fixture';

const PACKAGES = [
  '@modern-js/app-tools',
  '@modern-js/runtime',
  'rsbuild-plugin-vanilla-extract',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  'react',
  'react-dom',
  '@types/react',
  // Modern.js type-checks the build.
  'typescript',
];

let dir: string;
let r: RunResult;
let server: Server | undefined;

beforeAll(async () => {
  dir = makeFixture('modern-app', { packages: PACKAGES });
  r = await run(BIN.modern(), ['build'], dir);
  console.log(`[modern] build ${r.seconds}s`);
});

afterAll(async () => {
  await server?.stop();
  await closeBrowser();
  cleanup();
});

/** Classes of the element with `data-testid` in `html`. */
const classOf = (html: string, testId: string): string[] =>
  (new RegExp(`<\\w+ class="([^"]+)" data-testid="${testId}"`).exec(html)?.[1] ?? '').split(' ').filter(Boolean);

test('modern build (client + SSR bundle)', () => {
  if (!r.ok) console.log(r.log);
  expect(r.ok).toBe(true);
  // Both environments emitted their output (Rsbuild's "built in <time>" lines are not
  // reliable: the time can be negative when the clock moves during the build).
  expect(readAll(path.join(dir, 'dist/bundles'), '.js').length).toBeGreaterThan(0);
  expect(readAll(path.join(dir, 'dist/static/js'), '.js').length).toBeGreaterThan(0);
  expect(fs.existsSync(path.join(dir, 'dist/html/index/index.html'))).toBe(true);
});

test('server and client bundles export the same class names; the CSS holds their rules', () => {
  const serverJs = readAll(path.join(dir, 'dist/bundles'), '.js');
  const clientJs = readAll(path.join(dir, 'dist/static/js'), '.js');
  const css = readAll(path.join(dir, 'dist/static/css'), '.css');
  // Production: short identifiers.
  const title = /var title = "(_?[0-9a-z]+)"/.exec(clientJs)?.[1];
  expect(title).toBeTruthy();
  expect(serverJs).toContain(`var title = "${title}"`);
  expect(ruleOf(css, title as string)).toMatch(/^color:var\(--\w+\);font-size:31px;?$/);
  expect(css).toMatch(new RegExp(`\\.${title}:+after \\{\\s*content: "docs/guide";`));
  // No CSS from the node environment.
  expect(readAll(path.join(dir, 'dist/bundles'), '.css')).toBe('');
  expect(serverJs).not.toContain('.vanilla.css');
});

test.skipIf(Boolean(launchError))('modern serve: SSR HTML with the classes, hydrated page styled', async () => {
  expect(r.ok).toBe(true);
  const port = await freePort();
  server = startServer(BIN.modern(), ['serve'], dir, { PORT: String(port) });
  const url = `http://127.0.0.1:${port}/`;
  let html = '';
  for (const t = Date.now(); Date.now() - t < 60_000 && !html;) {
    html = await fetch(url).then(
      (res) => (res.ok ? res.text() : ''),
      () => '',
    );
    if (!html) await new Promise((res) => setTimeout(res, 200));
  }
  if (!html) console.log(server.log);
  const [title] = classOf(html, 'title');
  const [base, calm] = classOf(html, 'card');
  expect(title).toMatch(/^_?[0-9a-z]+$/);
  expect(calm).toBeTruthy();
  const linked = [...html.matchAll(/<link href="(\/[^"]+\.css)" rel="stylesheet"/g)].map((m) => m[1] as string);
  const css = (await Promise.all(linked.map((h) => fetch(`http://127.0.0.1:${port}${h}`).then((x) => x.text())))).join(
    '\n',
  );
  for (const cls of [title, base, calm] as string[]) expect(ruleOf(css, cls)).toBeTruthy();

  const { errors, elements } = await probe(url, '[data-testid="card"]', {
    '[data-testid="title"]': ['color', 'font-size'],
    '[data-testid="card"]': ['background-color', 'padding-top'],
  });
  expect(errors).toEqual([]);
  expect(elements['[data-testid="title"]']?.style).toEqual({ color: 'rgb(255, 105, 180)', 'font-size': '31px' });
  expect(elements['[data-testid="card"]']?.style).toEqual({
    'background-color': 'rgb(219, 234, 254)',
    'padding-top': '12px',
  });
  await server.stop();
  server = undefined;
});

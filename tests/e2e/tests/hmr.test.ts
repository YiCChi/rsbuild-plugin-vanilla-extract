// Browser HMR with Playwright + Chromium against `rsbuild dev`: edits to a style file,
// to a style file it imports and to a plain .ts module it imports must reach the page as
// hot updates (computed style changes, the page is not reloaded, React state survives).
// Also under a splitChunks config that moves node_modules into a vendors chunk, the
// setup Rsbuild's docs report as breaking HMR with @vanilla-extract/webpack-plugin.
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';
import { type Browser, chromium, type Page } from 'playwright';

import { BUILD_DONE, CONFIG, cleanup, edit, freePort, makeFixture, type Proc, startProc } from './helpers/fixture';

afterAll(cleanup);

// Chromium needs system libraries that a bare Linux box may lack. Locally, skip with the
// reason; in CI (CI=true) a missing browser is a failure.
const launchError: Error | undefined = await chromium.launch().then(
  (b) => b.close().then(() => undefined),
  (e: Error) => e,
);
if (launchError) {
  if (process.env.CI) throw launchError;
  console.warn(`[hmr] skipped: Chromium cannot start here.\n${launchError.message}`);
}

const STYLES = {
  'src/tokens.ts': `export const gap = '3px';\n`,
  'src/theme.css.ts': `import { createGlobalTheme } from '@vanilla-extract/css';
export const vars = createGlobalTheme(':root', { color: { brand: 'rgb(255, 0, 0)' } });
`,
  'src/box.css.ts': `import { style } from '@vanilla-extract/css';
import { vars } from './theme.css';
import { gap } from './tokens';
export const box = style({ color: vars.color.brand, margin: gap, padding: '1px' });
`,
};

// Plain DOM code accepts its own updates (re-runs and sets the class again), as any
// non-framework app does to get HMR instead of reloads.
const VANILLA = {
  'src/index.ts': `import { box } from './box.css';
if (import.meta.webpackHot) import.meta.webpackHot.accept();
let el = document.getElementById('box');
if (!el) {
  el = document.createElement('div');
  el.id = 'box';
  el.textContent = 'box';
  document.body.append(el);
}
el.className = box;
`,
};

const REACT = {
  'src/index.tsx': `import { createRoot } from 'react-dom/client';
import { App } from './App';
createRoot(document.getElementById('root')!).render(<App />);
`,
  'src/App.tsx': `import { useState } from 'react';
import { box } from './box.css';
export function App() {
  const [n, setN] = useState(0);
  return <button id="box" className={box} onClick={() => setN(n + 1)}>{n}</button>;
}
`,
};

const SPLIT_CHUNKS = `{ chunks: 'all', cacheGroups: { vendors: { test: /[\\\\/]node_modules[\\\\/]/, name: 'vendors', enforce: true } } }`;

interface Variant {
  name: string;
  react: boolean;
  splitChunks: boolean;
}

const variants: Variant[] = [
  { name: 'vanilla', react: false, splitChunks: false },
  { name: 'vanilla + vendors splitChunks', react: false, splitChunks: true },
  { name: 'react', react: true, splitChunks: false },
  { name: 'react + vendors splitChunks', react: true, splitChunks: true },
];

type Box = { color: string; margin: string; padding: string; text: string };
const readBox = (page: Page): Promise<Box> =>
  page.$eval('#box', (el) => {
    const s = getComputedStyle(el);
    return { color: s.color, margin: s.margin, padding: s.padding, text: el.textContent ?? '' };
  });

describe.skipIf(Boolean(launchError))('browser HMR', () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(() => browser?.close());

  describe.each(variants)('$name', ({ name, react, splitChunks }) => {
    let dir: string;
    let server: Proc;
    let page: Page;
    let loads = 0;
    let hotUpdates = 0;
    const errors: string[] = [];
    const consoleLog: string[] = [];

    beforeAll(async () => {
      const port = await freePort();
      const tools = splitChunks ? `, tools: { rspack: { optimization: { splitChunks: ${SPLIT_CHUNKS} } } }` : '';
      const plugins = react ? 'plugins: [pluginReact()], ' : '';
      dir = makeFixture(
        `hmr-${name.replace(/\W+/g, '-')}`,
        { ...STYLES, ...(react ? REACT : VANILLA) },
        {
          config: CONFIG(
            `{ ${plugins}source: { entry: { index: './src/index.${react ? 'tsx' : 'ts'}' } }, server: { port: ${port}, strictPort: true }, dev: { progressBar: false }${tools} }`,
            react ? `import { pluginReact } from '@rsbuild/plugin-react';` : '',
          ),
        },
      );
      server = startProc(dir, ['dev']);
      if (!(await server.waitFor(BUILD_DONE, 1, 60_000))) throw new Error(`dev server: ${server.log}`);
      page = await browser.newPage();
      page.on('load', () => {
        loads++;
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => consoleLog.push(`[${m.type()}] ${m.text()}`));
      page.on('response', (r) => {
        if (/hot-update\.(?:js|json)/.test(r.url())) hotUpdates++;
      });
      // Wait until the HMR client is connected, so no edit is missed.
      const connected = page.waitForEvent('console', {
        predicate: (m) => m.text().includes('[rsbuild] WebSocket connected.'),
        timeout: 30_000,
      });
      await page.goto(`http://localhost:${port}/`);
      await page.waitForSelector('#box');
      await connected;
      await page.evaluate(() => {
        (window as unknown as { __marker: string }).__marker = 'kept';
      });
      if (react) {
        await page.click('#box');
        await page.click('#box');
      }
    });
    afterAll(async () => {
      await page?.close();
      await server?.stop();
    });

    test('initial computed style', async () => {
      expect(await readBox(page)).toMatchObject({ color: 'rgb(255, 0, 0)', margin: '3px', padding: '1px' });
      if (react) expect((await readBox(page)).text).toBe('2');
    });

    const steps: Array<[string, string, (s: string) => string, keyof Box, string]> = [
      [
        'edit the .css.ts itself',
        'src/box.css.ts',
        (s) => s.replace(`padding: '1px'`, `padding: '5px'`),
        'padding',
        '5px',
      ],
      [
        'edit a .css.ts it imports',
        'src/theme.css.ts',
        (s) => s.replace('rgb(255, 0, 0)', 'rgb(0, 0, 255)'),
        'color',
        'rgb(0, 0, 255)',
      ],
      ['edit a plain .ts it imports', 'src/tokens.ts', (s) => s.replace('3px', '7px'), 'margin', '7px'],
    ];

    for (const [label, file, fn, prop, value] of steps) {
      test(`${label}: hot update, no reload`, async () => {
        const before = hotUpdates;
        edit(dir, file, fn);
        await page.waitForFunction(
          ([p, v]) => {
            const el = document.getElementById('box');
            return el ? getComputedStyle(el)[p as 'color'] === v : false;
          },
          [prop, value],
          { timeout: 20_000 },
        );
        // Let the update settle before the next edit, as a person would. Rspack 2.3.4's
        // two CSS HMR paths (the extracted chunk's apply handler and CssExtract's
        // per-module reloadAll, debounced by 50 ms) can race when a second update lands
        // within that window, and the page then falls back to a full reload.
        await page.waitForTimeout(300);
        expect(hotUpdates).toBeGreaterThan(before);
        expect(loads, `page reloaded; browser console:\n${consoleLog.join('\n')}\n${server.log.slice(-1500)}`).toBe(1);
        expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe('kept');
        if (react) expect((await readBox(page)).text).toBe('2');
        // The stylesheet was swapped, not duplicated.
        const links = await page.$$eval('link[rel=stylesheet]', (ls) =>
          ls.map((l) => (l as HTMLLinkElement).href.split('?')[0]),
        );
        expect(links.length).toBe(new Set(links).size);
        expect(errors).toEqual([]);
      });
    }
  });
});

// Loads built outputs in Playwright Chromium without a server: requests to ORIGIN are
// answered from the output directory on disk.
import fs from 'node:fs';
import path from 'node:path';

import pixelmatch from 'pixelmatch';
import { type Browser, type BrowserContext, chromium } from 'playwright';
import { PNG } from 'pngjs';

const ORIGIN = 'http://conformance.test';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.map': 'application/json',
};

// Upstream's projects (playwright.config.ts): Desktop and Mobile Chromium.
export const VIEWPORTS = {
  desktop: { width: 1200, height: 1080 },
  mobile: { width: 414, height: 896 },
} as const;
export type Viewport = keyof typeof VIEWPORTS;

export interface PageResult {
  /** `document.body.innerHTML` once the page has loaded. */
  body: string;
  /** Errors thrown by the page or logged with console.error (failed loads: see `missing`). */
  errors: string[];
  /** Paths the page requested that the output does not have. */
  missing: string[];
  /** CSS rules the page's stylesheets hold (0 means no CSS reached the page). */
  cssRules: number;
  /** Computed `color` of every element in the body, in document order. */
  colors: string[];
  screenshots: Partial<Record<Viewport, Buffer>>;
  /** `window.__VE_EXPORTS__` (the probe environment). */
  exports?: unknown;
}

export async function launch(): Promise<Browser> {
  return chromium.launch();
}

async function context(browser: Browser, dir: string, viewport: Viewport, missing: string[]): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[viewport], deviceScaleFactor: 1 });
  await ctx.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const file = path.join(dir, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(dir) || !fs.existsSync(file)) {
      if (!missing.includes(url.pathname)) missing.push(url.pathname);
      return route.fulfill({ status: 404, body: '' });
    }
    await route.fulfill({
      status: 200,
      contentType: TYPES[path.extname(file)] ?? 'application/octet-stream',
      body: fs.readFileSync(file),
    });
  });
  return ctx;
}

/** Opens `<dir>/index.html`; with `shots`, takes a viewport screenshot per viewport. */
export async function openPage(
  browser: Browser,
  dir: string,
  { shots = [], probe = false }: { shots?: Viewport[]; probe?: boolean } = {},
): Promise<PageResult> {
  const result: PageResult = { body: '', errors: [], missing: [], cssRules: 0, colors: [], screenshots: {} };
  const viewports: Viewport[] = shots.length ? shots : ['desktop'];
  for (const [i, viewport] of viewports.entries()) {
    const ctx = await context(browser, dir, viewport, result.missing);
    try {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => result.errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) result.errors.push(m.text());
      });
      await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
      if (i === 0) {
        result.body = await page.evaluate(() => document.body.innerHTML);
        result.cssRules = await page.evaluate(() =>
          [...document.styleSheets].reduce((n, sheet) => n + sheet.cssRules.length, 0),
        );
        result.colors = await page.evaluate(() =>
          [...document.body.querySelectorAll('*')].map((el) => getComputedStyle(el).color),
        );
        if (probe) {
          const raw = await page.evaluate(() => (window as unknown as { __VE_EXPORTS__?: string }).__VE_EXPORTS__);
          result.exports = raw === undefined ? undefined : JSON.parse(raw);
        }
      }
      if (shots.includes(viewport)) result.screenshots[viewport] = await page.screenshot();
    } finally {
      await ctx.close();
    }
  }
  return result;
}

export interface PixelDiff {
  /** Pixels that differ beyond pixelmatch's per-pixel threshold. */
  pixels: number;
  ratio: number;
  sameSize: boolean;
}

/** Pixel diff of two PNG screenshots (pixelmatch threshold 0.1, anti-aliasing ignored). */
export function diffPng(a: Buffer, b: Buffer): PixelDiff {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  if (pa.width !== pb.width || pa.height !== pb.height) return { pixels: Number.NaN, ratio: 1, sameSize: false };
  const pixels = pixelmatch(pa.data, pb.data, undefined, pa.width, pa.height, { threshold: 0.1 });
  return { pixels, ratio: pixels / (pa.width * pa.height), sameSize: true };
}

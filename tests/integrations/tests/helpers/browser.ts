// Chromium (Playwright) for the checks that need a rendered page: computed styles prove
// that the CSS reached the page and matches the class names in the markup.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { type Browser, chromium } from 'playwright';

// Chromium needs system libraries that a bare Linux box may lack. Locally, browser
// checks skip with the reason; in CI (CI=true) a missing browser is a failure.
export const launchError: Error | undefined = await chromium.launch().then(
  (b) => b.close().then(() => undefined),
  (err: Error) => err,
);
if (launchError) {
  if (process.env.CI) throw launchError;
  console.warn(`[integrations] browser checks skipped: Chromium cannot start here.\n${launchError.message}`);
}

let browser: Promise<Browser> | undefined;
export const getBrowser = (): Promise<Browser> => {
  browser ??= chromium.launch();
  return browser;
};
export async function closeBrowser(): Promise<void> {
  const b = browser;
  browser = undefined;
  if (b) await (await b).close();
}

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export interface StaticServer {
  url: string;
  close: () => Promise<void>;
}

/** Serve `dir` on 127.0.0.1 (`/a/b` falls back to `/a/b.html`, then `/a/b/index.html`). */
export function serveStatic(dir: string): Promise<StaticServer> {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const base = path.join(dir, pathname);
    const file = [base, `${base}.html`, path.join(base, 'index.html')].find(
      (f) => f.startsWith(dir) && fs.existsSync(f) && fs.statSync(f).isFile(),
    );
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

export interface Probe {
  /** Errors the page threw or logged with console.error. */
  errors: string[];
  /** For each selector: class attribute and the requested computed style properties. */
  elements: Record<string, { className: string; style: Record<string, string> } | null>;
}

/** Open `url`, wait for `waitFor`, and read classes and computed styles of `selectors`. */
export async function probe(
  url: string,
  waitFor: string,
  selectors: Record<string, string[]>,
  { timeout = 30_000 } = {},
): Promise<Probe> {
  const page = await (await getBrowser()).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  try {
    await page.goto(url, { waitUntil: 'load', timeout });
    await page.waitForSelector(waitFor, { timeout });
    const elements = await page.evaluate((sel) => {
      const out: Record<string, { className: string; style: Record<string, string> } | null> = {};
      for (const [s, props] of Object.entries(sel)) {
        const el = document.querySelector(s);
        if (!el) {
          out[s] = null;
          continue;
        }
        const cs = getComputedStyle(el);
        out[s] = {
          className: el.getAttribute('class') ?? '',
          style: Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)])),
        };
      }
      return out;
    }, selectors);
    return { errors, elements };
  } finally {
    await page.close();
  }
}

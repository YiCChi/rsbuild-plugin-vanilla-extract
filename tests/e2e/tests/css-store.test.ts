// The in-memory CSS store behind the virtual CSS modules (css-store.ts in the plugin):
// many edits in a watch build and in a dev server must never fail a build (Rspack
// rebuilds the previous compilation's virtual CSS modules before the style modules, so
// their entries must still be there), and the store must stay bounded. The pause
// before the last edits lets entries age (an entry that is merely old is still needed).
// RSBUILD_VANILLA_EXTRACT_DEBUG=store makes the plugin log the store size after each
// compilation; it is a test hook, not an API.
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import {
  BUILD_DONE,
  BUILD_FAILED,
  CONFIG,
  cleanup,
  css,
  edit,
  freePort,
  lastBuild,
  makeFixture,
  type Proc,
  sleep,
  startProc,
  touch,
} from './helpers/fixture';

afterAll(cleanup);

const FILES = {
  ...APP,
  // A scope no edit below touches until the very end.
  'src/card.css.ts': `import { style } from '@vanilla-extract/css';\nexport const card = style({ borderWidth: 1 });\n`,
  'src/index.ts': `import { card } from './card.css';\n${APP['src/index.ts']}console.log(card);\n`,
};
const SCOPES = 3; // theme, button, card
const DEBUG = { RSBUILD_VANILLA_EXTRACT_DEBUG: 'store' };

const storeSize = (p: Proc) => {
  const m = [...p.log.matchAll(/css store \S+: entries=(\d+) bytes=(\d+)/g)].pop();
  return m ? { entries: Number(m[1]), bytes: Number(m[2]) } : undefined;
};

interface Session {
  proc: () => Proc;
  dir: () => string;
  /** The CSS the process currently serves / wrote. */
  readCss: () => Promise<string>;
}

function editSession(label: string, s: Session) {
  const step = async (rel: string, fn: (src: string) => string, expected: string, atomic: boolean) => {
    const p = s.proc();
    const before = p.count(BUILD_DONE);
    edit(s.dir(), rel, fn, { atomic });
    // Wait for a build finished after this edit and for the new CSS (an edit may take
    // more than one build to settle), then check that no build failed on the way.
    const t = Date.now();
    let text = '';
    while (Date.now() - t < 30_000) {
      if (p.count(BUILD_FAILED) > 0) break;
      text = await s.readCss();
      if (p.count(BUILD_DONE) > before && text.includes(expected)) break;
      await sleep(50);
    }
    expect(p.count(BUILD_FAILED), p.log).toBe(0);
    expect(p.log).not.toMatch(/Module executor stopped|\berror\b/);
    expect(text, p.log).toContain(expected);
  };

  test(`${label}: initial build`, async () => {
    const p = s.proc();
    expect(await p.waitFor(BUILD_DONE, 1, 60_000), p.log).toBe(true);
    expect(p.count(BUILD_FAILED), p.log).toBe(0);
    expect(storeSize(p)?.entries).toBe(SCOPES);
  });

  test(`${label}: 12 edits of one style file, in place and atomic`, async () => {
    for (let i = 0; i < 12; i++) {
      const px = 21 + i;
      await step(
        'src/button.css.ts',
        (src) => src.replace(/fontSize: \d+ }/, `fontSize: ${px} }`),
        `font-size: ${px}px`,
        i % 2 === 1,
      );
    }
  });

  test(`${label}: 6 edits of an imported style file`, async () => {
    for (let i = 0; i < 6; i++) {
      const color = `#12345${i}`;
      await step('src/theme.css.ts', (src) => src.replace(/brand: '[^']+'/, `brand: '${color}'`), color, i % 2 === 0);
    }
  });

  // Saving a file without changing it rebuilds its virtual CSS module (same request)
  // ahead of the style module: the store entry of a scope no recent edit touched must
  // still be there.
  test(`${label}: after a pause, edit another file, save the untouched scope, edit it`, async () => {
    await sleep(2500);
    await step('src/button.css.ts', (src) => src.replace(/fontSize: \d+ }/, 'fontSize: 40 }'), 'font-size: 40px', true);
    const p = s.proc();
    const before = p.count(BUILD_DONE);
    touch(s.dir(), 'src/card.css.ts');
    expect(await p.waitFor(BUILD_DONE, before + 1, 30_000), p.log).toBe(true);
    expect(p.count(BUILD_FAILED), p.log).toBe(0);
    expect(await s.readCss()).toContain('border-width: 1px');
    await step('src/card.css.ts', (src) => src.replace('borderWidth: 1', 'borderWidth: 3'), 'border-width: 3px', false);
  });

  test(`${label}: the store holds one entry per scope`, () => {
    const size = storeSize(s.proc());
    expect(size?.entries).toBe(SCOPES);
    expect(size?.bytes).toBeLessThan(2000);
  });

  // A failed compilation must not prune: the next build still rebuilds the virtual CSS
  // modules of the last good one ahead of the style modules.
  test(`${label}: a failed build keeps the entries the next build needs`, async () => {
    const p = s.proc();
    const until = async (cond: () => boolean | Promise<boolean>) => {
      const t = Date.now();
      while (Date.now() - t < 30_000) {
        if (await cond()) return true;
        await sleep(50);
      }
      return false;
    };
    const failed = p.count(BUILD_FAILED);
    edit(s.dir(), 'src/button.css.ts', (src) =>
      src.replace('export const base', 'export const base = ;\nexport const base2'),
    );
    expect(await until(() => p.count(BUILD_FAILED) > failed), p.log).toBe(true);
    const done = p.count(BUILD_DONE);
    touch(s.dir(), 'src/card.css.ts');
    expect(await until(() => p.count(BUILD_DONE) > done), p.log).toBe(true);
    const afterTouch = p.count(BUILD_DONE);
    edit(s.dir(), 'src/button.css.ts', (src) =>
      src.replace('export const base = ;\nexport const base2', 'export const base'),
    );
    const fixed = await until(async () => {
      const text = await s.readCss();
      return (
        p.count(BUILD_DONE) > afterTouch &&
        text.includes('font-size: 40px') &&
        text.includes('border-width: 3px') &&
        lastBuild(p) === 'ok'
      );
    });
    expect(fixed, p.log).toBe(true);
    expect(p.log).not.toMatch(/Module executor stopped/);
  });
}

describe('css store: build --watch', () => {
  let dir = '';
  let p: Proc;
  beforeAll(() => {
    dir = makeFixture('store-watch', FILES);
    p = startProc(dir, ['build', '--watch', '--mode', 'development'], DEBUG);
  });
  afterAll(() => p.stop());
  editSession('watch', { proc: () => p, dir: () => dir, readCss: async () => css(dir) });
});

describe('css store: dev server', () => {
  let dir = '';
  let p: Proc;
  let port = 0;
  beforeAll(async () => {
    port = await freePort();
    dir = makeFixture('store-dev', FILES, {
      config: CONFIG(`{ server: { port: ${port}, strictPort: true }, dev: { progressBar: false } }`),
    });
    p = startProc(dir, ['dev'], DEBUG);
  });
  afterAll(() => p.stop());
  editSession('dev', {
    proc: () => p,
    dir: () => dir,
    readCss: async () => {
      const html = await fetch(`http://localhost:${port}/`).then((r) => r.text());
      const href = /href="([^"]+\.css)"/.exec(html)?.[1];
      if (!href) throw new Error(`no stylesheet in ${html}`);
      return fetch(`http://localhost:${port}${href}`).then((r) => r.text());
    },
  });
});

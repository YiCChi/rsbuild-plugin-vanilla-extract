// `rsbuild build --watch`: rebuilds after edits to style files and their dependencies.
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import {
  BUILD_DONE,
  BUILD_FAILED,
  cleanup,
  count,
  css,
  edit,
  lastBuild,
  makeFixture,
  type Proc,
  sleep,
  startProc,
} from './helpers/fixture';

afterAll(cleanup);

const DONE = BUILD_DONE;

/** Log of the most recent build (up to its DONE line). */
const lastBuildLog = (p: Proc) => p.log.split(DONE).slice(-2).join('|');

describe('watch', () => {
  let dir: string;
  let w: Proc;
  beforeAll(() => {
    dir = makeFixture('watch', APP);
    w = startProc(dir, ['build', '--watch', '--mode', 'development']);
  });
  afterAll(() => w.stop());

  /**
   * Apply an edit, then wait until a build that started after it has finished with the
   * expected outcome (one save can trigger more than one build) and `check` holds.
   */
  const step = async (
    rel: string,
    fn: (s: string) => string,
    want: 'ok' | 'fail',
    check: (css: string) => boolean = () => true,
  ) => {
    const before = w.count(DONE);
    edit(dir, rel, fn);
    const t = Date.now();
    while (Date.now() - t < 30_000) {
      if (w.count(DONE) > before && lastBuild(w) === (want === 'fail' ? 'failed' : 'ok') && check(css(dir)))
        return true;
      await sleep(50);
    }
    return false;
  };

  test('initial build', async () => {
    expect(await w.waitFor(DONE, 1), w.log).toBe(true);
    expect(css(dir)).toContain('hotpink');
  });

  test('edit .css.ts itself', async () => {
    const ok = await step(
      'src/button.css.ts',
      (s) => s.replace('fontSize: 20', 'fontSize: 22'),
      'ok',
      (c) => c.includes('font-size: 22px'),
    );
    expect(ok, w.log.slice(-2000)).toBe(true);
    expect(w.log).not.toMatch(/importModule|Module executor stopped/);
  });

  test('edit imported .css.ts', async () => {
    const ok = await step(
      'src/theme.css.ts',
      (s) => s.replace('hotpink', 'teal'),
      'ok',
      (c) => c.includes('teal'),
    );
    expect(ok, w.log.slice(-2000)).toBe(true);
    expect(css(dir)).not.toContain('hotpink');
  });

  test('edit plain ts dependency', async () => {
    const ok = await step(
      'src/tokens.ts',
      (s) => s.replace('3px', '7px'),
      'ok',
      (c) => c.includes('margin: 7px'),
    );
    expect(ok, w.log.slice(-2000)).toBe(true);
  });

  test('break .css.ts (reports an error)', async () => {
    const failed = w.count(BUILD_FAILED);
    const ok = await step(
      'src/button.css.ts',
      (s) => s.replace('export const base', 'export const base = ;\nexport const base2'),
      'fail',
    );
    expect(ok, w.log.slice(-2000)).toBe(true);
    expect(w.count(BUILD_FAILED)).toBeGreaterThan(failed);
    expect(lastBuildLog(w)).toMatch(/Syntax Error/);
  });

  test('fix it again', async () => {
    const ok = await step(
      'src/button.css.ts',
      (s) => s.replace('export const base = ;\nexport const base2', 'export const base'),
      'ok',
      (c) => c.includes('font-size: 22px') && c.includes('teal'),
    );
    expect(ok, w.log.slice(-2000)).toBe(true);
    expect(w.log).not.toMatch(/importModule|Module executor stopped/);
  });

  // The style module that imports a broken module emits a placeholder and is rebuilt on
  // the next compilation (importModule recorded no dependencies for it).
  test('break a plain ts dependency, fix it again', async () => {
    const broken = await step(
      'src/tokens.ts',
      (s) => s.replace('export const gap', 'export const = ;\nexport const gap'),
      'fail',
    );
    expect(broken, w.log.slice(-2000)).toBe(true);
    expect(lastBuildLog(w)).toMatch(/Syntax Error/);
    const fixed = await step(
      'src/tokens.ts',
      (s) => s.replace('export const = ;\nexport const gap', 'export const gap'),
      'ok',
      (c) => c.includes('margin: 7px') && c.includes('font-size: 22px'),
    );
    expect(fixed, w.log.slice(-2000)).toBe(true);
    expect(w.log).not.toMatch(/Module executor stopped/);
  });

  // The style file runs, creates a style, then throws: the build fails with the error, and
  // once fixed, the CSS is that of the fixed file, nothing of the failed run.
  test('throw while a .css.ts runs, fix it again', async () => {
    const thrown = 'export const stale = style({ color: "crimson" });\nthrow new Error("ve-runtime-boom");\n';
    const broken = await step('src/button.css.ts', (s) => `${s}${thrown}`, 'fail');
    expect(broken, w.log.slice(-2000)).toBe(true);
    expect(lastBuildLog(w)).toMatch(/ve-runtime-boom/);
    const fixed = await step(
      'src/button.css.ts',
      (s) => s.replace(thrown, ''),
      'ok',
      (c) => c.includes('margin: 7px') && c.includes('font-size: 22px'),
    );
    expect(fixed, w.log.slice(-2000)).toBe(true);
    expect(css(dir)).not.toContain('crimson');
  });
});

describe('node-modules-lib', () => {
  let dir: string;
  let w: Proc;
  beforeAll(async () => {
    dir = makeFixture('node-modules-lib', {
      'node_modules/fake-ve-lib/package.json': JSON.stringify({
        name: 'fake-ve-lib',
        type: 'module',
        sideEffects: false,
        exports: { './box.css.js': './box.css.js' },
      }),
      'node_modules/fake-ve-lib/box.css.js': `import { setFileScope, endFileScope } from '@vanilla-extract/css/fileScope';
import { style } from '@vanilla-extract/css';
setFileScope('src/box.css.ts', 'fake-ve-lib');
export const box = style({ color: 'rebeccapurple' });
endFileScope();
`,
      'src/panel.css.ts': `import { style } from '@vanilla-extract/css';\nimport { box } from 'fake-ve-lib/box.css.js';\nexport const panel = style([box, { padding: 1 }]);\n`,
      'src/index.ts': `import { panel } from './panel.css';\nimport { box } from 'fake-ve-lib/box.css.js';\nconsole.log(panel, box);\n`,
    });
    w = startProc(dir, ['build', '--watch']);
    await w.waitFor(DONE, 1);
  });
  afterAll(() => w.stop());

  test('library VE source evaluated (CSS present)', () => {
    expect(css(dir), w.log).toMatch(/#639/);
  });

  test('library rule emitted once', () => {
    expect(count(css(dir), '#639')).toBe(1);
  });

  test('library CSS survives editing its importer', async () => {
    // Wait for a build that started after the edit, not for the second build overall: the
    // initial build can finish twice before the edit (seen in CI).
    const before = w.count(DONE);
    edit(dir, 'src/panel.css.ts', (s) => s.replace('padding: 1', 'padding: 2'));
    const t = Date.now();
    while (Date.now() - t < 30_000 && !(w.count(DONE) > before && /padding: 2px/.test(css(dir)))) await sleep(50);
    expect(css(dir), w.log.slice(-2000)).toMatch(/padding: 2px/);
    expect(css(dir)).toMatch(/#639/);
  });
});

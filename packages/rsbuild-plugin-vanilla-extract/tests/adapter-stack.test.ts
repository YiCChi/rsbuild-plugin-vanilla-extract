// The eval layer pushes its collector onto @vanilla-extract/css/adapter's stack before a
// style file runs (`?ve-setup`) and pops it after (`?ve-teardown`). That module is one
// instance per process (an external of the eval layer), shared by every build: when the
// style file throws, the stack must still be restored, and when the setup never ran (a
// module failed to build), nothing may be popped.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { createRsbuild, type ModifyRspackConfigUtils, type RsbuildPlugin, type Rspack } from '@rsbuild/core';
import { afterAll, describe, expect, rs, test } from '@rstest/core';
import type { Adapter } from '@vanilla-extract/css';

import {
  build,
  loadPlugin,
  makeFixture,
  readAll,
  removeFixtures,
  veLinks,
  waitUntil,
  writeFileAtomic,
} from './helpers/build';

afterAll(removeFixtures);

// These tests run Rsbuild (builds, watchers, dev servers): a loaded runner (Windows CI)
// takes well over the 5 s default. Waits inside tests fail first, with their own message.
rs.setConfig({ testTimeout: 120_000 });

type AdapterModule = {
  setAdapter: (a: Adapter) => void;
  removeAdapter: () => void;
  registerClassName: (c: string, fileScope?: unknown) => void;
};

/** The file scope module the plugin uses for `dir`. */
const fileScopeOf = (dir: string) =>
  createRequire(path.join(dir, 'package.json'))('@vanilla-extract/css/fileScope') as { hasFileScope: () => boolean };

/** The adapter module the plugin uses for `dir` (resolved from the project root, as the plugin does). */
const adapterOf = (dir: string) =>
  createRequire(path.join(dir, 'package.json'))('@vanilla-extract/css/adapter') as AdapterModule;

/**
 * Push a sentinel adapter, run `fn`, then check that the sentinel is the current adapter
 * again: anything left above it is a leaked collector.
 */
async function withSentinel(dir: string, fn: () => Promise<void>): Promise<string[]> {
  const ve = adapterOf(dir);
  const seen: string[] = [];
  ve.setAdapter({
    appendCss() {},
    registerClassName: (c: string) => {
      seen.push(c);
    },
    registerComposition() {},
    markCompositionUsed() {},
    onEndFileScope() {},
    getIdentOption: () => 'short',
  });
  try {
    await fn();
    ve.registerClassName('probe');
  } finally {
    ve.removeAdapter();
  }
  return seen;
}

const STYLE = `import { style } from '@vanilla-extract/css';\n`;
const INDEX = { 'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n` };

describe('adapter stack after a failed evaluation (PR review 2.1)', () => {
  test.each([
    [
      'the style file throws',
      { 'src/a.css.ts': `${STYLE}export const a = style({ color: 'red' });\nthrow new Error('ve-boom');\n` },
    ],
    [
      'a module it imports throws',
      {
        'src/tokens.ts': `export const brand = 'red';\nthrow new Error('ve-boom');\n`,
        'src/a.css.ts': `${STYLE}import { brand } from './tokens';\nexport const a = style({ color: brand });\n`,
      },
    ],
    [
      'an imported style file throws',
      {
        'src/b.css.ts': `${STYLE}export const b = style({ color: 'red' });\nthrow new Error('ve-boom');\n`,
        'src/a.css.ts': `${STYLE}import { b } from './b.css';\nexport const a = style([b]);\n`,
      },
    ],
  ])('%s: the collector and the file scope are removed', async (_, files) => {
    const dir = makeFixture('adapter-throw', { ...files, ...INDEX }, veLinks());
    const seen = await withSentinel(dir, async () => {
      await expect(build(dir, { mode: 'production' })).rejects.toThrow();
    });
    expect(seen).toEqual(['probe']);
    // Fix review 5: the file scope set for the style file is ended too.
    expect(fileScopeOf(dir).hasFileScope()).toBe(false);
  });

  // Fix review 5. A plain module calling style() at its top level runs before the style file
  // that imports it sets its file scope: vanilla-extract rejects it. A file scope left over
  // from a failed evaluation would accept it, with its CSS under that scope.
  test('watch: after a style file threw, style() outside a file scope is still rejected', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture(
      'file-scope-watch',
      {
        'src/a.css.ts': `${STYLE}export const a = style({ color: 'crimson' });\nthrow new Error('ve-boom');\n`,
        'src/helper.ts': `import { style } from '@vanilla-extract/css';\nexport const fromHelper = style({ color: 'olive' });\n`,
        ...INDEX,
      },
      veLinks(),
    );
    // The error messages of each build ([] when it passed).
    const builds: string[][] = [];
    const done: RsbuildPlugin = {
      name: 'done',
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          (compiler as Rspack.Compiler).hooks.done.tap('done', (stats) => {
            builds.push((stats.toJson({ errors: true }).errors ?? []).map((e) => e.message));
          });
        });
      },
    };
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: {
        mode: 'development',
        logLevel: 'silent',
        output: { minify: false },
        plugins: [pluginVanillaExtract(), done],
      },
    });
    const state = () => JSON.stringify(builds);
    const OLD = /ve-boom/;
    const NEW = /Styles were unable to be assigned to a file/;
    const watching = await rsbuild.build({ watch: true });
    try {
      await waitUntil(
        () => builds.length >= 1,
        () => `the first build (${state()})`,
      );
      expect(builds[0]?.some((m) => OLD.test(m))).toBe(true);
      writeFileAtomic(
        path.join(dir, 'src/a.css.ts'),
        `${STYLE}import { fromHelper } from './helper';\nexport const a = style([fromHelper, { color: 'teal' }]);\n`,
      );
      // A build of the edited file, not "the second build": the watcher may also rebuild the
      // old file once more (it can report the fixture's files again right after it starts).
      // Each build fails: with the old file's error, or with the file scope error.
      const wrong = () => builds.find((errors) => !errors.length || errors.some((m) => !OLD.test(m) && !NEW.test(m)));
      await waitUntil(
        () => builds.some((errors) => errors.some((m) => NEW.test(m))),
        () => `the file scope error (${state()})`,
        { fail: () => (wrong() ? `unexpected build result ${JSON.stringify(wrong())}` : undefined) },
      );
      expect(wrong()).toBeUndefined();
    } finally {
      await watching.close();
    }
    expect(fileScopeOf(dir).hasFileScope()).toBe(false);
  });

  test('a syntax error (the setup never ran): nothing else is removed', async () => {
    const dir = makeFixture(
      'adapter-syntax',
      { 'src/a.css.ts': `${STYLE}export const a = style({ color: 'red' }));\n`, ...INDEX },
      veLinks(),
    );
    const seen = await withSentinel(dir, async () => {
      await expect(build(dir, { mode: 'production' })).rejects.toThrow();
    });
    expect(seen).toEqual(['probe']);
  });

  test('the layer guard (a Module Federation shared module) throws: the collector is removed', async () => {
    const dir = makeFixture(
      'adapter-guard',
      {
        'src/a.css.ts': `import { recipe } from '@vanilla-extract/recipes';\nexport const a = recipe({ base: { color: 'teal' } });\n`,
        'src/index.ts': `import { a } from './a.css';\nconsole.log(a());\n`,
      },
      veLinks(),
    );
    const seen = await withSentinel(dir, async () => {
      await expect(
        build(dir, {
          mode: 'production',
          tools: {
            rspack: (c: Rspack.Configuration, { rspack }: ModifyRspackConfigUtils) => {
              c.plugins?.push(
                new rspack.sharing.ConsumeSharedPlugin({
                  consumes: { '@vanilla-extract/recipes': { singleton: true, requiredVersion: false } },
                }),
              );
            },
          },
        }),
      ).rejects.toThrow();
    });
    expect(seen).toEqual(['probe']);
  });

  test('watch: a style file that throws, then is fixed, leaves no collector behind and no stale CSS', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture(
      'adapter-watch',
      {
        'src/a.css.ts': `${STYLE}export const stale = style({ color: 'crimson' });\nthrow new Error('ve-boom');\n`,
        'src/index.ts': `import * as a from './a.css';\nconsole.log(a);\n`,
      },
      veLinks(),
    );
    // The error messages of each build ([] when it passed).
    const builds: string[][] = [];
    const done: RsbuildPlugin = {
      name: 'done',
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          (compiler as Rspack.Compiler).hooks.done.tap('done', (stats) => {
            builds.push((stats.toJson({ errors: true }).errors ?? []).map((e) => e.message));
          });
        });
      },
    };
    const state = () => JSON.stringify(builds);
    const OLD = /ve-boom/;
    const seen = await withSentinel(dir, async () => {
      const rsbuild = await createRsbuild({
        cwd: dir,
        config: {
          mode: 'development',
          logLevel: 'silent',
          output: { minify: false },
          plugins: [pluginVanillaExtract(), done],
        },
      });
      const watching = await rsbuild.build({ watch: true });
      try {
        await waitUntil(
          () => builds.length >= 1,
          () => `the first build (${state()})`,
        );
        expect(builds[0]?.some((m) => OLD.test(m))).toBe(true);
        writeFileAtomic(path.join(dir, 'src/a.css.ts'), `${STYLE}export const fresh = style({ color: 'teal' });\n`);
        // A build of the fixed file, not "the second build": the watcher may also rebuild the
        // old file once more (it can report the fixture's files again right after it starts).
        // A build fails only with the old file's error; the last one passes, with the new CSS.
        const wrong = () => builds.find((errors) => errors.some((m) => !OLD.test(m)));
        await waitUntil(
          () =>
            builds.length >= 2 &&
            builds.at(-1)?.length === 0 &&
            readAll(path.join(dir, 'dist'), '.css').includes('teal'),
          () => `a build of the fixed file (${state()})`,
          { fail: () => (wrong() ? `unexpected build error ${JSON.stringify(wrong())}` : undefined) },
        );
        expect(wrong()).toBeUndefined();
      } finally {
        await watching.close();
      }
    });
    expect(seen).toEqual(['probe']);
    const css = fs
      .readdirSync(path.join(dir, 'dist'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.css'))
      .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'utf8'))
      .join('\n');
    expect(css).toContain('teal');
    expect(css).not.toContain('crimson');
  });
});

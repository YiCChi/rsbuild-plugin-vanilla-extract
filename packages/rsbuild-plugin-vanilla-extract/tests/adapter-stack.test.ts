// The eval layer pushes its collector onto @vanilla-extract/css/adapter's stack before a
// style file runs (`?ve-setup`) and pops it after (`?ve-teardown`). That module is one
// instance per process (an external of the eval layer), shared by every build: when the
// style file throws, the stack must still be restored, and when the setup never ran (a
// module failed to build), nothing may be popped.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createRsbuild, type ModifyRspackConfigUtils, type RsbuildPlugin, type Rspack } from '@rsbuild/core';
import { afterAll, describe, expect, test } from '@rstest/core';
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
    const logs: string[] = [];
    const results: boolean[] = [];
    const done: RsbuildPlugin = {
      name: 'done',
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          (compiler as Rspack.Compiler).hooks.done.tap('done', (stats) => {
            results.push(stats.hasErrors());
            for (const e of stats.toJson({ errors: true }).errors ?? []) logs.push(e.message);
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
    const watching = await rsbuild.build({ watch: true });
    try {
      await waitUntil(
        () => results.length >= 1,
        () => `the first build (${JSON.stringify(results)})`,
      );
      expect(results[0]).toBe(true);
      writeFileAtomic(
        path.join(dir, 'src/a.css.ts'),
        `${STYLE}import { fromHelper } from './helper';\nexport const a = style([fromHelper, { color: 'teal' }]);\n`,
      );
      // The build of the new file, not "the second build": a save may reach the watcher as
      // more than one change. Every build after the first one fails, with this error.
      await waitUntil(
        () => /Styles were unable to be assigned to a file/.test(logs.join('\n')),
        () => `the file scope error (${JSON.stringify(results)}): ${logs.join('\n')}`,
      );
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(results.every(Boolean)).toBe(true);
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
    const results: boolean[] = [];
    const done: RsbuildPlugin = {
      name: 'done',
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          (compiler as Rspack.Compiler).hooks.done.tap('done', (stats) => {
            results.push(stats.hasErrors());
          });
        });
      },
    };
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
          () => results.length >= 1,
          () => `the first build (${JSON.stringify(results)})`,
        );
        expect(results[0]).toBe(true);
        writeFileAtomic(path.join(dir, 'src/a.css.ts'), `${STYLE}export const fresh = style({ color: 'teal' });\n`);
        // The build of the fixed file, not "the second build": a save may reach the watcher
        // as more than one change. Every build after the first one succeeds.
        await waitUntil(
          () => results.length >= 2 && readAll(path.join(dir, 'dist'), '.css').includes('teal'),
          () => `the CSS of the fixed file (${JSON.stringify(results)})`,
        );
        expect(results.slice(1).some(Boolean)).toBe(false);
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

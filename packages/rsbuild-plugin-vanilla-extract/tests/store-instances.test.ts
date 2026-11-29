// Several Rsbuild instances of one project in one process share an environment store
// entry (same package, environment and options: same key). It lives while any of their
// compilers does: closing one must not take it from another that is still building or
// watching (review of the fix branch, item 1). A single instance that builds again
// registers it again.
import path from 'node:path';

import { createRsbuild, type RsbuildPlugin, type Rspack } from '@rsbuild/core';
import { afterAll, describe, expect, rs, test } from '@rstest/core';

import { loadPlugin, makeFixture, readAll, removeFixtures, veLinks, waitUntil, writeFileAtomic } from './helpers/build';

afterAll(removeFixtures);

// These tests run Rsbuild (builds, watchers, dev servers): a loaded runner (Windows CI)
// takes well over the 5 s default. Waits inside tests fail first, with their own message.
rs.setConfig({ testTimeout: 120_000 });

const STORE = '__RSBUILD_VANILLA_EXTRACT__';
const storeKeys = () => Object.keys((globalThis as unknown as Record<string, object | undefined>)[STORE] ?? {});

const STYLE_COUNT = 300;
function files(): Record<string, string> {
  const out: Record<string, string> = { 'src/plain.ts': 'console.log(1);\n' };
  const imports: string[] = [];
  for (let i = 0; i < STYLE_COUNT; i++) {
    out[`src/s${i}.css.ts`] =
      `import { style } from '@vanilla-extract/css';\nexport const s${i} = style({ zIndex: ${i} });\n`;
    imports.push(`export { s${i} } from './s${i}.css';`);
  }
  out['src/index.ts'] = `${imports.join('\n')}\n`;
  return out;
}

/** A plugin that calls `fn` with each compilation's error state. */
const onDone = (fn: (hasErrors: boolean) => void): RsbuildPlugin => ({
  name: 'done',
  setup(api) {
    api.onAfterCreateCompiler(({ compiler }) => {
      (compiler as Rspack.Compiler).hooks.done.tap('done', (stats) => fn(stats.hasErrors()));
    });
  },
});

describe('one store entry, several instances (fix review 1)', () => {
  test('two builds of one root at once: the small one finishing does not break the big one', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture('store-concurrent', files(), veLinks());
    const before = storeKeys();
    const instance = (entry: string, out: string) =>
      createRsbuild({
        cwd: dir,
        config: {
          mode: 'production',
          logLevel: 'silent',
          source: { entry: { index: entry } },
          output: { minify: false, distPath: { root: out } },
          plugins: [pluginVanillaExtract()],
        },
      });
    const [big, small] = await Promise.all([
      instance('./src/index.ts', 'dist-big'),
      instance('./src/plain.ts', 'dist-small'),
    ]);
    await Promise.all([big.build().then((r) => r.close()), small.build().then((r) => r.close())]);
    expect(readAll(path.join(dir, 'dist-big'), '.css')).toContain(`z-index: ${STYLE_COUNT - 1}`);
    // Released once both are closed.
    expect(storeKeys().filter((k) => !before.includes(k))).toEqual([]);
  });

  test('two dev servers on one root: closing one, the other still rebuilds after an edit', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture(
      'store-dev',
      {
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
        'src/index.ts': `import { a } from './a.css';\ndocument.body.className = a;\n`,
      },
      veLinks(),
    );
    const results: Array<boolean[]> = [[], []];
    const servers = [];
    for (const i of [0, 1]) {
      const rsbuild = await createRsbuild({
        cwd: dir,
        config: {
          mode: 'development',
          logLevel: 'silent',
          server: { port: 41_000 + Math.floor(Math.random() * 2000), printUrls: false },
          dev: { writeToDisk: true },
          output: { distPath: { root: `dist-${i}` } },
          plugins: [pluginVanillaExtract(), onDone((errors) => results[i]?.push(errors))],
        },
      });
      servers.push(await rsbuild.startDevServer());
    }
    const state = () => JSON.stringify(results);
    // No build may fail, before the edit or after it (rebuilds of the old file included).
    const fail = () => (results.flat().some(Boolean) ? 'a build failed' : undefined);
    try {
      await waitUntil(
        () => !!results[0]?.length && !!results[1]?.length,
        () => `the first build of both (${state()})`,
        { fail },
      );
      // The one that registered last.
      await servers[1]?.server.close();
      const built = results[0]?.length ?? 0;
      writeFileAtomic(
        path.join(dir, 'src/a.css.ts'),
        `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'teal' });\n`,
      );
      // The rebuild that has the edit, not "the next build": the watcher may also rebuild the
      // old file once more (it can report the fixture's files again right after it starts).
      await waitUntil(
        () => (results[0]?.length ?? 0) > built && readAll(path.join(dir, 'dist-0'), '.css').includes('teal'),
        () => `a rebuild with the edit (${state()})`,
        { fail },
      );
      expect(results.flat().some(Boolean)).toBe(false);
    } finally {
      for (const s of servers) await s.server.close();
    }
  });

  // Review of PR #2, 2.3: an entry goes into the store when a compiler takes it, not when
  // the config is made (inspectConfig makes no compiler, so nothing would release it).
  test('inspectConfig alone leaves nothing in the store', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture('store-inspect', { 'src/index.ts': 'console.log(1);\n' }, veLinks());
    const before = storeKeys();
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: {
        mode: 'production',
        logLevel: 'silent',
        environments: { web: {}, node: { output: { target: 'node' } } },
        plugins: [pluginVanillaExtract()],
      },
    });
    await rsbuild.inspectConfig();
    expect(storeKeys().filter((k) => !before.includes(k))).toEqual([]);
  });

  test('one instance: inspectConfig, then build twice, then a dev server twice', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture(
      'store-reuse',
      {
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
        'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
      },
      veLinks(),
    );
    const before = storeKeys();
    const results: boolean[] = [];
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: {
        mode: 'production',
        logLevel: 'silent',
        output: { minify: false },
        server: { port: 43_000 + Math.floor(Math.random() * 2000), printUrls: false },
        plugins: [pluginVanillaExtract(), onDone((errors) => results.push(errors))],
      },
    });
    await rsbuild.inspectConfig();
    for (let i = 0; i < 2; i++) {
      await (await rsbuild.build()).close();
      expect(readAll(path.join(dir, 'dist'), '.css')).toContain('color: plum');
    }
    for (let i = 0; i < 2; i++) {
      const built = results.length;
      const { server } = await rsbuild.startDevServer();
      await waitUntil(
        () => results.length > built,
        () => `dev server ${i + 1} to build (${JSON.stringify(results)})`,
        { fail: () => (results.some(Boolean) ? 'a build failed' : undefined) },
      );
      await server.close();
    }
    // Two builds, then at least one per dev server (a watcher may rebuild once more), none failed.
    expect(results.length).toBeGreaterThanOrEqual(4);
    expect(results.some(Boolean)).toBe(false);
    expect(storeKeys().filter((k) => !before.includes(k))).toEqual([]);
  });
});

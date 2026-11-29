// Two Rsbuild instances in one process, same root and environment name, different
// plugin settings: each must keep its own settings (the plugin's per-environment
// state is keyed by root, environment name and identifiers).
import { afterAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import { cleanup, css, js, makeFixture, runNode } from './helpers/fixture';

afterAll(cleanup);

const TWO = (mode: 'concurrent' | 'sequential') => `import { createRsbuild } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
const make = (identifiers, root) =>
  createRsbuild({
    cwd: process.cwd(),
    rsbuildConfig: { mode: 'production', logLevel: 'error', output: { minify: false, distPath: { root } }, plugins: [pluginVanillaExtract({ identifiers })] },
  });
const a = await make('debug', 'dist-a');
const b = await make('short', 'dist-b');
${mode === 'concurrent' ? 'await Promise.all([a.build(), b.build()]);' : 'await a.build();\nawait b.build();'}
`;

describe.each(['concurrent', 'sequential'] as const)('two instances, %s builds', (mode) => {
  test('each keeps its identifiers', async () => {
    const dir = makeFixture(`two-${mode}`, { ...APP, 'two.mjs': TWO(mode) });
    const r = await runNode(dir, 'two.mjs');
    expect(r.ok, r.log).toBe(true);
    expect(css(dir, 'dist-a')).toMatch(/\.button_base__\w+ \{/);
    expect(js(dir, 'dist-a')).toMatch(/button_base__/);
    expect(css(dir, 'dist-b')).toMatch(/hotpink/);
    expect(css(dir, 'dist-b') + js(dir, 'dist-b')).not.toMatch(/button_base__|theme_themeClass__/);
  });
});

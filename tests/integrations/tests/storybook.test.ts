// storybook-rsbuild (storybook-react-rsbuild): the builder loads the project's
// rsbuild.config.mjs, which registers the plugin. `storybook build` must put the
// story's classes in the iframe bundle and their CSS next to it; the preview iframe
// renders with those styles (built and dev).
// The fixture's package.json has `"sideEffects": false`: the virtual CSS modules must
// survive it.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { closeBrowser, launchError, probe, serveStatic } from './helpers/browser';
import {
  BIN,
  cleanup,
  freePort,
  list,
  makeFixture,
  type RunResult,
  read,
  readAll,
  ruleOf,
  run,
  type Server,
  startServer,
} from './helpers/fixture';

const PACKAGES = [
  'storybook',
  'storybook-react-rsbuild',
  '@rsbuild/core',
  '@rsbuild/plugin-react',
  'rsbuild-plugin-vanilla-extract',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  'react',
  'react-dom',
  'typescript',
];
const ENV = { STORYBOOK_DISABLE_TELEMETRY: '1' };
const STORY = '/iframe.html?id=button--large&viewMode=story';
const SELECTORS = {
  '[data-testid="ve-button"]': ['color', 'font-size', 'padding-top', 'border-top-style'],
  '[data-testid="ve-button"] span': ['font-weight', 'text-transform'],
};
const STYLES = {
  '[data-testid="ve-button"]': {
    color: 'rgb(255, 105, 180)',
    'font-size': '20px',
    'padding-top': '12px',
    'border-top-style': 'none',
  },
  '[data-testid="ve-button"] span': { 'font-weight': '700', 'text-transform': 'uppercase' },
};

let dev: Server | undefined;
afterAll(async () => {
  await dev?.stop();
  await closeBrowser();
  cleanup();
});

describe('storybook build', () => {
  let dir: string;
  let out: string;
  let r: RunResult;

  beforeAll(async () => {
    dir = makeFixture('storybook', { packages: PACKAGES });
    out = path.join(dir, 'storybook-static');
    r = await run(BIN.storybook(), ['build', '--output-dir', 'storybook-static', '--disable-telemetry'], dir, ENV);
    console.log(`[storybook] build ${r.seconds}s`);
  });

  test('builds the preview', () => {
    if (!r.ok) console.log(r.log);
    expect(r.ok).toBe(true);
    expect(r.log).toMatch(/Storybook build completed successfully/);
    expect(list(out, '')).toEqual(expect.arrayContaining(['iframe.html', 'index.json']));
  });

  test('the story bundle holds the class names, the CSS their rules', () => {
    const story = list(out, '.iframe.bundle.js').filter((f) => f.startsWith('Button-stories'));
    expect(story).toHaveLength(1);
    const js = read(out, story[0] as string);
    const recipe =
      /defaultClassName:"(_?[0-9a-z]+)",variantClassNames:\{size:\{sm:"(_?[0-9a-z]+)",lg:"(_?[0-9a-z]+)"\}\}/.exec(js);
    expect(recipe).toBeTruthy();
    const [, base, sm, lg] = recipe as unknown as [string, string, string, string];
    const css = readAll(out, '.css');
    expect(ruleOf(css, base)).toMatch(/^color:var\(--\w+\);padding:var\(--\w+\);border:none$/);
    expect(ruleOf(css, sm)).toBe('font-size:12px');
    expect(ruleOf(css, lg)).toBe('font-size:20px');
    // createTheme and the globalStyle that combines two classes.
    expect(css).toMatch(/\.\w+\{--\w+:#ff69b4;--\w+:12px\}/);
    expect(css).toMatch(/\.\w+ \.\w+\{text-transform:uppercase\}/);
  });

  test('registered from .storybook/main.ts (rsbuildFinal) instead: the same CSS', async () => {
    const alt = makeFixture('storybook', { packages: PACKAGES });
    fs.rmSync(path.join(alt, 'rsbuild.config.mjs'));
    fs.writeFileSync(
      path.join(alt, '.storybook/main.ts'),
      `import { mergeRsbuildConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
import type { StorybookConfig } from 'storybook-react-rsbuild';

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.tsx'],
  framework: 'storybook-react-rsbuild',
  core: { disableTelemetry: true },
  rsbuildFinal: (config) => mergeRsbuildConfig(config, { plugins: [pluginVanillaExtract()] }),
};
export default config;
`,
    );
    const r2 = await run(
      BIN.storybook(),
      ['build', '--output-dir', 'storybook-static', '--disable-telemetry'],
      alt,
      ENV,
    );
    expect(r2.ok).toBe(true);
    const strip = (css: string) => css.replace(/\/\*# sourceMappingURL=.*\*\//g, '');
    expect(strip(readAll(path.join(alt, 'storybook-static'), '.css'))).toBe(strip(readAll(out, '.css')));
  });

  test.skipIf(Boolean(launchError))('the built story renders with the styles', async () => {
    const server = await serveStatic(out);
    try {
      const { errors, elements } = await probe(`${server.url}${STORY}`, '[data-testid="ve-button"]', SELECTORS);
      expect(errors).toEqual([]);
      for (const [sel, style] of Object.entries(STYLES)) expect(elements[sel]?.style).toEqual(style);
      expect(elements['[data-testid="ve-button"]']?.className).toMatch(/^_?[0-9a-z]+ _?[0-9a-z]+$/);
    } finally {
      await server.close();
    }
  });
});

describe.skipIf(Boolean(launchError))('storybook dev', () => {
  test('the dev preview renders the story with debug class names and their styles', async () => {
    const dir = makeFixture('storybook', { packages: PACKAGES });
    const port = await freePort();
    dev = startServer(
      BIN.storybook(),
      [
        'dev',
        '--ci',
        '--no-open',
        '--exact-port',
        '--port',
        String(port),
        '--host',
        '127.0.0.1',
        '--disable-telemetry',
      ],
      dir,
      ENV,
    );
    expect(await dev.waitFor(/Storybook ready|Local:\s+http/, 120_000)).toBe(true);
    const { errors, elements } = await probe(
      `http://127.0.0.1:${port}${STORY}`,
      '[data-testid="ve-button"]',
      SELECTORS,
      {
        timeout: 60_000,
      },
    );
    if (errors.length) console.log(dev.log);
    expect(errors).toEqual([]);
    expect(elements['[data-testid="ve-button"]']?.className).toMatch(/^button_button__\w+ button_button_size_lg__\w+$/);
    for (const [sel, style] of Object.entries(STYLES)) expect(elements[sel]?.style).toEqual(style);
    await dev.stop();
    dev = undefined;
  });
});

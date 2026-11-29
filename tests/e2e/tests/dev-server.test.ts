// `rsbuild dev` with @rsbuild/plugin-react, checked over HTTP (the browser side is in hmr.test.ts).
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { APP, BUTTON } from './helpers/app';
import {
  BUILD_DONE,
  CONFIG,
  cleanup,
  freePort,
  makeFixture,
  type Proc,
  startProc,
  writeFiles,
} from './helpers/fixture';

afterAll(cleanup);

describe('react-dev', () => {
  let dir: string;
  let d: Proc;
  let port: number;
  beforeAll(async () => {
    port = await freePort();
    const { 'src/index.ts': _, ...files } = APP;
    dir = makeFixture(
      'react-dev',
      {
        ...files,
        'src/index.tsx': `import { createRoot } from 'react-dom/client';
import { button } from './button.css';
createRoot(document.getElementById('root')!).render(<button className={button()}>hi</button>);
`,
      },
      {
        config: CONFIG(
          `{ plugins: [pluginReact()], server: { port: ${port}, strictPort: true }, dev: { progressBar: false } }`,
          `import { pluginReact } from '@rsbuild/plugin-react';`,
        ),
      },
    );
    d = startProc(dir, ['dev']);
  });
  afterAll(() => d.stop());

  test('dev server compiles with plugin-react (no react-refresh in eval layer)', async () => {
    expect(await d.waitFor(BUILD_DONE, 1, 60_000), d.log).toBe(true);
    expect(d.log).not.toMatch(/error|react-refresh/i);
  });

  /** The CSS the dev server serves for the page. */
  const servedCss = async () => {
    const html = await fetch(`http://localhost:${port}/`).then((r) => r.text());
    const href = /href="([^"]+\.css)"/.exec(html)?.[1];
    expect(href, html).toBeTruthy();
    return fetch(`http://localhost:${port}${href}`).then((r) => r.text());
  };

  test('served CSS contains debug class', async () => {
    const cssText = await servedCss();
    expect(cssText).toMatch(/button_base__/);
    expect(cssText).toContain('font-size: 20px');
  });

  test('rebuild after .css.ts edit', async () => {
    const before = d.count(BUILD_DONE);
    writeFiles(dir, { 'src/button.css.ts': BUTTON.replace('fontSize: 20', 'fontSize: 24') });
    expect(await d.waitFor(BUILD_DONE, before + 1, 30_000), d.log.slice(-800)).toBe(true);
    expect(d.log).not.toMatch(/build failed|importModule/);
    const cssText = await servedCss();
    expect(cssText).toContain('font-size: 24px');
    expect(cssText).not.toContain('font-size: 20px');
  });
});

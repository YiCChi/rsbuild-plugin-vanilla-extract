// Declaration shims of Rslib bundleless output (`<name>_css.d.ts` / `.d.cts`): they
// re-export what the source's declarations declare, the default export included, in ESM
// and in CommonJS output (where a style file is a concatenated module, with no resource of
// its own). The library (fixtures/rslib-bundleless-dts) has a default export written three
// ways, and a file that mentions `export default` only in a comment and a string.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { BIN, cleanup, installed, link, makeFixture, type RunResult, read, run } from './helpers/fixture';

afterAll(cleanup);

describe('declaration shims of bundleless output with a default export (PR review 2.2)', () => {
  let lib: string;
  let built: RunResult;
  beforeAll(async () => {
    lib = makeFixture('rslib-bundleless-dts', {
      packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', 'typescript'],
    });
    built = await run(BIN.rslib(), ['build'], lib);
  });

  test('builds', () => {
    expect(built.ok, built.log).toBe(true);
    expect(built.log).not.toMatch(/autoExtension/);
  });

  // Fix review 8: without `dts.autoExtension`, Rslib writes `button.css.d.ts` for the
  // CommonJS output, and `button_css.d.cts` (for `button_css.cjs`) re-exports
  // `./button.css.cjs`, whose declarations TypeScript looks for in `button.css.d.cts`.
  test('CommonJS declarations without dts.autoExtension: a warning naming the option', async () => {
    const copy = makeFixture('rslib-bundleless-dts', {
      packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', 'typescript'],
    });
    const r = await run(BIN.rslib(), ['build'], copy, { DTS_NO_AUTO_EXTENSION: '1' });
    expect(r.ok, r.log).toBe(true);
    expect(r.log).toMatch(/environment "cjs".*_css\.d\.cts.*`dts: \{ autoExtension: true \}`/);
    expect(r.log.match(/autoExtension: true/g)).toHaveLength(1);
  });

  test.each([
    ['esm', 'js', 'd.ts'],
    ['cjs', 'cjs', 'd.cts'],
  ])('%s: the shim re-exports the default export when the source has one', (format, js, dts) => {
    for (const name of ['plain', 'aliased', 'forward']) {
      const from = JSON.stringify(`./${name}.css.${js}`);
      expect(read(lib, `dist/${format}/${name}_css.${dts}`), name).toBe(
        `export * from ${from};\nexport { default } from ${from};\n`,
      );
    }
    expect(read(lib, `dist/${format}/none_css.${dts}`)).toBe(`export * from ${JSON.stringify(`./none.css.${js}`)};\n`);
  });

  test('CommonJS and ESM consumers (node16, nodenext) type-check default imports of the style modules', async () => {
    const consumer = path.join(path.dirname(lib), 'dts-consumer');
    fs.mkdirSync(consumer, { recursive: true });
    link(path.join(consumer, 'node_modules/ve-dts-kit'), lib);
    fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'dts-consumer', type: 'commonjs' }));
    fs.writeFileSync(
      path.join(consumer, 'cjs.cts'),
      `import plain = require('ve-dts-kit/dist/cjs/plain_css.cjs');
import aliased = require('ve-dts-kit/dist/cjs/aliased_css.cjs');
import forward = require('ve-dts-kit/dist/cjs/forward_css.cjs');
export const a: string = plain.default + plain.named + aliased.default + forward.default;
`,
    );
    fs.writeFileSync(
      path.join(consumer, 'esm.mts'),
      `import plain, { named } from 've-dts-kit/dist/esm/plain_css.js';
import aliased from 've-dts-kit/dist/esm/aliased_css.js';
import forward from 've-dts-kit/dist/esm/forward_css.js';
export const a: string = plain + named + aliased + forward;
`,
    );
    for (const resolution of ['node16', 'nodenext']) {
      fs.writeFileSync(
        path.join(consumer, `tsconfig.${resolution}.json`),
        JSON.stringify({
          compilerOptions: { strict: true, noEmit: true, module: resolution, moduleResolution: resolution },
          files: ['cjs.cts', 'esm.mts'],
        }),
      );
      const tsc = await run(
        path.join(installed('typescript'), 'bin/tsc'),
        ['-p', `tsconfig.${resolution}.json`],
        consumer,
      );
      expect(tsc.log, resolution).toBe('');
      expect(tsc.ok, resolution).toBe(true);
    }
  });
});

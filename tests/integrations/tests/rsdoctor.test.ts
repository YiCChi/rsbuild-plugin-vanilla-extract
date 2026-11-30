// Rsdoctor: Rsbuild registers @rsdoctor/rspack-plugin when `RSDOCTOR=true` and the package
// is installed. In afterPlugins, Rsdoctor replaces every rule with `use`, `loaders`, `oneOf`
// or `rules` with a copy (and puts a proxy around non-ESM loaders); at beforeRun it adds
// probe loaders around ESM and builtin loaders. The build must still evaluate the style
// files and give the same CSS and JS.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, describe, expect, test } from '@rstest/core';

import { BIN, cleanup, makeFixture, readAll, run } from './helpers/fixture';

afterAll(cleanup);

const PACKAGES = ['@rsbuild/core', '@rsdoctor/rspack-plugin', '@vanilla-extract/css', 'rsbuild-plugin-vanilla-extract'];

/**
 * CSS and JS of a build of `dir` (one fixture for both builds: development output names
 * modules by their path).
 *
 * Rsdoctor always starts its report server and writes `~/.cache/rsdoctor/mcp.json`; with
 * `CI` it opens no browser and closes the server when the build is done. It ignores `CI`
 * when `RSTEST=true`, which childEnv() removes. The home directory is one in the fixture,
 * so the test writes nothing to the real one.
 */
async function build(dir: string, mode: 'production' | 'development', rsdoctor: boolean) {
  const home = path.join(dir, '.home');
  fs.mkdirSync(home, { recursive: true });
  const args = ['build', ...(mode === 'development' ? ['--mode', 'development'] : [])];
  const env = { CI: 'true', RSDOCTOR: String(rsdoctor), HOME: home, USERPROFILE: home };
  const r = await run(BIN.rsbuild(), args, dir, env);
  if (!r.ok) throw new Error(`build failed in ${dir}:\n${r.log}`);
  return { log: r.log, css: readAll(path.join(dir, 'dist'), '.css'), js: readAll(path.join(dir, 'dist'), '.js') };
}

/**
 * The lines of development output, sorted: it orders modules by identifier, which
 * Rsdoctor's loaders are part of, and so is the full hash.
 */
const devLines = (js: string) =>
  js
    .split('\n')
    .filter((l) => !l.includes('__webpack_require__.h = () =>'))
    .sort();

describe.each(['production', 'development'] as const)('%s build with RSDOCTOR=true', (mode) => {
  test('the same CSS and JS as without Rsdoctor', async () => {
    const dir = makeFixture('getting-started', { packages: PACKAGES });
    const doctor = await build(dir, mode, true);
    const plain = await build(dir, mode, false);
    expect(doctor.log).toMatch(/@rsdoctor\/rspack-plugin enabled/);
    expect(plain.log).not.toMatch(/rsdoctor/i);
    expect(plain.css).toMatch(/rebeccapurple|#639/);
    expect(doctor.css).toBe(plain.css);
    if (mode === 'production') expect(doctor.js).toBe(plain.js);
    else {
      expect(plain.js).toMatch(/var button = "button_button__\w+";/);
      expect(devLines(doctor.js)).toEqual(devLines(plain.js));
    }
  });
});

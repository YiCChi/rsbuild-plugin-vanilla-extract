// Design §7.2: in development, module ids are named after their request. The virtual CSS
// request must not carry the CSS itself, or every reference to the module repeats it.
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { DESIGN_SYSTEM } from './helpers/design-system';
import { type BuildResult, build, cleanup, css, js, makeFixture } from './helpers/fixture';

afterAll(cleanup);

const bytes = (dir: string, ext: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .reduce((n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size, 0);

describe('request length (development)', () => {
  let dir: string;
  let r: BuildResult;
  beforeAll(async () => {
    dir = makeFixture('request-length', DESIGN_SYSTEM);
    r = await build(dir, ['--mode', 'development']);
  });

  test('build passes, all CSS emitted', () => {
    expect(r.ok, r.log).toBe(true);
    const c = css(dir);
    expect(c).toContain('box-sizing: border-box');
    expect(c).toMatch(/--color-blue600__\w+: #/);
    expect(c).toMatch(/\.button_button_tone_red__\w+:hover/);
    expect(bytes(path.join(dir, 'dist'), '.css')).toBeGreaterThan(10_000);
  });

  // Before the change (CSS as base64/gzip in `?source=`), this fixture produced 115 KB of
  // development JS, 22 KB of it in 21 copies of the payload; now about 79 KB.
  test('virtual CSS requests carry a hash, not the CSS', () => {
    const j = js(dir);
    expect(j).not.toMatch(/\?source=/);
    const queries = j.match(/css-loader\.js\?[^!"]*/g) ?? [];
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q.length).toBeLessThan(80);
    console.log(
      JSON.stringify({
        jsBytes: bytes(path.join(dir, 'dist'), '.js'),
        cssBytes: bytes(path.join(dir, 'dist'), '.css'),
      }),
    );
    expect(bytes(path.join(dir, 'dist'), '.js')).toBeLessThan(90_000);
  });
});

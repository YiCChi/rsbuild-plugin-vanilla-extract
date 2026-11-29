import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { PLUGIN_NAME as CONSTANT_NAME, CSS_LOADER, ENTRY, REGISTRY, RUNTIME_DIR } from '../src/constants';
import vanillaCssLoader, { cssHash, cssRequest, parseCssQuery } from '../src/css-loader';
import { cssStore } from '../src/css-store';
import { PLUGIN_NAME, pluginVanillaExtract } from '../src/index';
import type { EvalResult } from '../src/process';
import { environmentStores } from '../src/store';

// Temp directories are created in beforeAll, not in the describe body: Rstest runs the
// body of every describe of the file even when a filter (-t) skips all its tests, and
// then runs none of its hooks.
describe('virtual CSS request', () => {
  let root: string;
  let file: string;
  let base: { key: string; root: string; packageName: string; file: string; hash: string };
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 've-css-request-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/button.css.ts'), '');
    file = path.join(root, 'src/app.css.ts');
    base = { key: 'k1', root, packageName: 'app', file, hash: 'h1' };
  });
  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  const parts = (request: string) => {
    const [match, rest] = request.split('!=!') as [string, string];
    const [loader, resource] = rest.split('!') as [string, string];
    const [loaderPath, query] = loader.split('?') as [string, string];
    return { match, loaderPath, query, resource };
  };

  test('a project scope: its own file is the resource, the query names the environment and the hash', () => {
    const r = parts(cssRequest({ ...base, fileScope: { filePath: 'src/button.css.ts', packageName: 'app' } }));
    expect(r.match).toBe(path.join(root, 'src/button.css.ts.vanilla.css'));
    expect(r.loaderPath).toBe(CSS_LOADER);
    expect(r.resource).toBe(path.join(root, 'src/button.css.ts'));
    expect(parseCssQuery(r.query)).toEqual({ key: 'k1', hash: 'h1' });
  });

  test('the request does not depend on the importer', () => {
    const a = cssRequest({ ...base, fileScope: { filePath: 'src/button.css.ts', packageName: 'app' } });
    const b = cssRequest({
      ...base,
      file: path.join(root, 'src/other.css.ts'),
      fileScope: { filePath: 'src/button.css.ts', packageName: 'app' },
    });
    expect(a).toBe(b);
  });

  test('a scope set by a library: evaluated through the importing file, scope in the query', () => {
    const r = parts(cssRequest({ ...base, fileScope: { filePath: 'src/box.css.ts', packageName: 'fake-lib' } }));
    expect(r.resource).toBe(file);
    expect(parseCssQuery(r.query)).toEqual({
      key: 'k1',
      hash: 'h1',
      fileScope: { filePath: 'src/box.css.ts', packageName: 'fake-lib' },
    });
  });

  test('a scope whose file does not exist is evaluated through the importing file', () => {
    const r = parts(cssRequest({ ...base, fileScope: { filePath: 'src/gone.css.ts', packageName: 'app' } }));
    expect(r.resource).toBe(file);
    expect(parseCssQuery(r.query).fileScope).toEqual({ filePath: 'src/gone.css.ts', packageName: 'app' });
  });

  test('characters that are special in requests are escaped in the query', () => {
    const r = cssRequest({ ...base, fileScope: { filePath: 'src/a!b?c&d.css.ts', packageName: 'x' } });
    const query = r.slice(r.indexOf(`${CSS_LOADER}?`) + CSS_LOADER.length).split('!')[0] as string;
    expect(query).not.toMatch(/[!]|\?.*\?/);
    expect(parseCssQuery(query).fileScope).toEqual({ filePath: 'src/a!b?c&d.css.ts', packageName: 'x' });
  });

  test('a resource override (bundleless: each style file its own modules): scope in the query', () => {
    const r = parts(
      cssRequest({ ...base, fileScope: { filePath: 'src/button.css.ts', packageName: 'app' }, resource: file }),
    );
    expect(r.match).toBe(path.join(root, 'src/button.css.ts.vanilla.css'));
    expect(r.resource).toBe(file);
    expect(parseCssQuery(r.query).fileScope).toEqual({ filePath: 'src/button.css.ts', packageName: 'app' });
  });

  test('a query without environment key or hash is rejected', () => {
    expect(() => parseCssQuery('?hash=a')).toThrow(/malformed virtual CSS request/);
    expect(() => parseCssQuery('?key=a')).toThrow(/malformed virtual CSS request/);
  });

  test('the CSS hash is short, URL-safe and content-addressed', () => {
    const css = Array.from({ length: 300 }, (_, i) => `.c${i} { margin: ${i}px; }`).join('\n');
    expect(cssHash(css)).toMatch(/^[\w-]{16}$/);
    expect(cssHash(css)).toBe(cssHash(`${css}`));
    expect(cssHash(css)).not.toBe(cssHash(`${css} `));
    expect(cssHash('')).toMatch(/^[\w-]{16}$/);
  });
});

describe('package surface', () => {
  test('plugin name', () => {
    expect(PLUGIN_NAME).toBe('rsbuild:vanilla-extract');
    expect(CONSTANT_NAME).toBe(PLUGIN_NAME);
    expect(pluginVanillaExtract().name).toBe(PLUGIN_NAME);
  });

  test('runtime files are resolved next to the module', () => {
    expect(path.dirname(ENTRY)).toBe(RUNTIME_DIR);
    expect(path.dirname(REGISTRY)).toBe(RUNTIME_DIR);
    expect(fs.existsSync(ENTRY)).toBe(true);
    expect(fs.existsSync(REGISTRY)).toBe(true);
  });
});

describe('virtual CSS loader', () => {
  const key = 'unit-css-loader';
  let file: string;
  let root: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 've-css-loader-'));
    file = path.join(root, 'src/x.css.ts');
    environmentStores()[key] = {
      identifiers: 'short',
      root,
      packageName: 'app',
      require: createRequire(path.join(process.cwd(), 'package.json')),
      requireExternal: createRequire(path.join(root, 'package.json')),
    };
  });
  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  const evalResult = (css: EvalResult['collector']['css']): EvalResult => ({
    collector: { css, localClassNames: [], composed: [], used: [] },
    registry: [],
    exportsNs: {},
  });

  const call = (hash: string, result: EvalResult, compiler: object = {}, extraQuery = '', k = key) => {
    const warnings: Error[] = [];
    let cacheable = true;
    let imports = 0;
    const ctx = {
      query: `?key=${k}&hash=${hash}${extraQuery}`,
      resourcePath: file,
      _compiler: compiler,
      importModule: async () => {
        imports++;
        return result;
      },
      emitWarning: (e: Error) => warnings.push(e),
      cacheable: (v = true) => {
        cacheable = v;
      },
    };
    const out = new Promise<string>((resolve, reject) => {
      (vanillaCssLoader as unknown as (this: unknown) => void).call({
        ...ctx,
        async: () => (err: Error | null, css?: string) => (err ? reject(err) : resolve(css ?? '')),
      });
    });
    return { out, compiler, warnings, cacheable: () => cacheable, imports: () => imports };
  };

  test('serves the stored CSS without evaluating', async () => {
    const compiler = {};
    cssStore(compiler).set('h-stored', '.a{color:red}');
    const c = call('h-stored', evalResult([]), compiler);
    expect(await c.out).toBe('.a{color:red}');
    expect(c.imports()).toBe(0);
  });

  test('evaluates the resource when the store has no entry', async () => {
    const result = evalResult([
      {
        css: { type: 'local', selector: '.x_a', rule: { color: 'red' } },
        fileScope: { filePath: 'src/x.css.ts', packageName: 'app' },
      },
    ]);
    const first = call('unknown', result);
    const css = await first.out;
    expect(css).toMatch(/\.x_a \{\s*color: red;\s*\}/);
    expect(first.imports()).toBe(1);
    expect(cssStore(first.compiler).get(cssHash(css))).toBe(css);
    // The hash did not match: never cache that module.
    expect(first.cacheable()).toBe(false);
    expect(first.warnings).toEqual([]);

    const exact = call(cssHash(css), result);
    expect(await exact.out).toBe(css);
    expect(exact.cacheable()).toBe(true);
  });

  test('warns when the scope no longer produces CSS', async () => {
    const c = call('gone', evalResult([]));
    expect(await c.out).toBe('');
    expect(c.warnings.map(String).join('\n')).toMatch(
      /src\/x\.css\.ts produced no CSS for file scope "src\/x\.css\.ts"/,
    );
  });
});

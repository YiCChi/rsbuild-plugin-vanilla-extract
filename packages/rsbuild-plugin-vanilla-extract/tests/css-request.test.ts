import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { CSS_LOADER } from '../src/constants';
import {
  compiledCssRequest,
  compiledCssText,
  cssHash,
  cssHashIn,
  cssRequest,
  isCssLoader,
  parseCssQuery,
  relativeCssImport,
  VIRTUAL_CSS,
  VIRTUAL_CSS_SUFFIX,
} from '../src/css-request';

const parts = (request: string) => {
  const [match, rest] = request.split('!=!') as [string, string];
  const [loader, resource] = rest.split('!') as [string, string];
  const [loaderPath, query] = loader.split('?') as [string, string];
  return { match, loader, loaderPath, query, resource };
};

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

  test('a copy of a compiled output’s CSS file: that file is the resource, named after the copy', () => {
    const cssFile = path.join(root, 'node_modules/ui-kit/dist/button.css.js.vanilla.css');
    const copy = path.join(root, 'src/_vanilla-extract/button-x_css.css');
    const out = '_vanilla-extract/button-x_css.css';
    const r = parts(compiledCssRequest({ key: 'k1', root, file, resource: cssFile, name: copy, hash: 'h1', out }));
    expect(r.match).toBe(`${copy}.vanilla.css`);
    expect(r.loaderPath).toBe(CSS_LOADER);
    expect(r.resource).toBe(cssFile);
    // `from`: one module per importing style file, named relative to the root.
    expect(parseCssQuery(r.query)).toEqual({ key: 'k1', hash: 'h1', from: 'src/app.css.ts', out });
  });

  test('a copied CSS file loses its sourceMappingURL comment', () => {
    expect(compiledCssText('.a{color:red}\n/*# sourceMappingURL=a.css.map */\n')).toBe('.a{color:red}\n\n');
    expect(compiledCssText('.a{}/*@ sourceMappingURL=data:application/json;base64,e30= */')).toBe('.a{}');
    expect(compiledCssText('.a{background:url(a.png)}')).toBe('.a{background:url(a.png)}');
  });

  test('relative @imports of a copied CSS file; URLs and commented-out ones are not', () => {
    expect(relativeCssImport('@import "./base.css";\n.a{}')).toBe('./base.css');
    expect(relativeCssImport("@import url('../x.css') screen;")).toBe('../x.css');
    expect(relativeCssImport('@import url(x.css);')).toBe('x.css');
    expect(relativeCssImport('@IMPORT "/abs.css";')).toBe('/abs.css');
    expect(relativeCssImport('@import "https://fonts.example/a.css";\n@import url(//cdn.example/b.css);')).toBe(
      undefined,
    );
    expect(relativeCssImport('/* @import "./x.css"; */ .a { color: red }')).toBe(undefined);
    expect(relativeCssImport('.a{background:url(a.png)}')).toBe(undefined);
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

// What the writer puts in a request, every reader gets back: the CSS loader (its query),
// the CSS store (module identifiers), the loader ahead of Rslib's extraction loader (the
// loaders of its context).
describe('virtual CSS request: writer and readers agree', () => {
  let root: string;
  let file: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 've-css-request-contract-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src/button.css.ts'), '');
    file = path.join(root, 'src/app.css.ts');
  });
  afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  const cases = () => {
    const common = { key: 'env-key', root, packageName: 'app', file };
    return [
      {
        name: 'own scope',
        options: { ...common, hash: cssHash('.a{}'), fileScope: { filePath: 'src/button.css.ts', packageName: 'app' } },
        query: { key: 'env-key', hash: cssHash('.a{}') },
      },
      {
        name: 'foreign scope with a package',
        options: { ...common, hash: cssHash('.b{}'), fileScope: { filePath: 'src/box.css.ts', packageName: 'kit' } },
        query: {
          key: 'env-key',
          hash: cssHash('.b{}'),
          fileScope: { filePath: 'src/box.css.ts', packageName: 'kit' },
        },
      },
      {
        name: 'bundleless, with `out`',
        options: {
          ...common,
          hash: cssHash('.c{}'),
          fileScope: { filePath: 'src/button.css.ts', packageName: 'app' },
          resource: file,
          out: 'linked/button_css.css',
        },
        query: {
          key: 'env-key',
          hash: cssHash('.c{}'),
          fileScope: { filePath: 'src/button.css.ts', packageName: 'app' },
          out: 'linked/button_css.css',
        },
      },
    ];
  };

  test('the CSS loader query round-trips key, hash, file scope and `out`', () => {
    for (const c of cases()) expect(parseCssQuery(parts(cssRequest(c.options)).query), c.name).toEqual(c.query);
  });

  test('module identifiers name the hash, also behind other loaders', () => {
    for (const c of cases()) {
      const request = cssRequest(c.options);
      expect(cssHashIn(`css|${request}`), c.name).toBe(c.options.hash);
      expect(cssHashIn(`/rspack/cssExtractLoader.js!${request}`), c.name).toBe(c.options.hash);
    }
    expect(cssHashIn(`${file}?hash=${cssHash('.a{}')}`)).toBe(undefined);
    expect(cssHashIn(path.join(root, 'src/plain.css'))).toBe(undefined);
  });

  test('the loader part is the plugin’s CSS loader; the match resource ends with the suffix', () => {
    for (const c of cases()) {
      const r = parts(cssRequest(c.options));
      expect(isCssLoader(r.loaderPath), c.name).toBe(true);
      expect(r.match.endsWith(VIRTUAL_CSS_SUFFIX), c.name).toBe(true);
      expect(VIRTUAL_CSS.test(r.match), c.name).toBe(true);
    }
    expect(isCssLoader(path.join(root, 'node_modules/css-loader/dist/cjs.js'))).toBe(false);
    expect(isCssLoader(`${CSS_LOADER}.map`)).toBe(false);
  });
});

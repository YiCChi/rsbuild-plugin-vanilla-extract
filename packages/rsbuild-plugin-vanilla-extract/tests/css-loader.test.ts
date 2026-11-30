import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, rs, test } from '@rstest/core';
import type { FileScope } from '@vanilla-extract/css';

import { PLUGIN_NAME as CONSTANT_NAME, ENTRY, REGISTRY, RUNTIME_DIR } from '../src/constants';
import vanillaCssLoader from '../src/css-loader';
import { compiledCssRequest, cssHash, cssQueryIn, cssRequest } from '../src/css-request';
import { cssStore } from '../src/css-store';
import { assetMarker } from '../src/evaluate';
import { PLUGIN_NAME, pluginVanillaExtract } from '../src/index';
import loader, { type LoaderOptions } from '../src/loader';
import type { EvalResult } from '../src/process';
import { environmentStores } from '../src/store';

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

// Temp directories are created in beforeAll, not in the describe body: Rstest runs the
// body of every describe of the file even when a filter (-t) skips all its tests, and
// then runs none of its hooks.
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

  const ownScope: FileScope = { filePath: 'src/x.css.ts', packageName: 'app' };
  // The CSS loader's query in the main loader's request for `fileScope`, evaluated through `file`.
  const queryFor = (hash: string, fileScope: FileScope) =>
    `?${cssQueryIn(cssRequest({ key, root, packageName: 'app', file, fileScope, hash, resource: file }))}`;

  const call = (hash: string, result: EvalResult, compiler: object = {}, fileScope = ownScope) => {
    const warnings: Error[] = [];
    let cacheable = true;
    let imports = 0;
    const ctx = {
      query: queryFor(hash, fileScope),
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

  test('a scope set by a library (`scope` / `pkg` in the query): only that scope’s CSS', async () => {
    const box: FileScope = { filePath: 'src/lib/box.css.ts', packageName: 'fake-lib' };
    const result = evalResult([
      { css: { type: 'local', selector: '.x_a', rule: { color: 'red' } }, fileScope: ownScope },
      { css: { type: 'local', selector: '.box_b', rule: { color: 'blue' } }, fileScope: box },
    ]);
    expect(queryFor('h', box)).toBe(`?key=${key}&hash=h&scope=src%2Flib%2Fbox.css.ts&pkg=fake-lib`);
    const c = call('unknown-box', result, {}, box);
    const css = await c.out;
    expect(css).toMatch(/\.box_b \{\s*color: blue;\s*\}/);
    expect(css).not.toMatch(/x_a/);
    expect(c.warnings).toEqual([]);
  });

  test('a copy of a compiled output’s CSS file: the resource itself when the store has no entry', async () => {
    const cssFile = path.join(root, 'node_modules/ui-kit/dist/a.css.js.vanilla.css');
    const source = '.k_a { color: red; }\n/*# sourceMappingURL=a.css.js.vanilla.css.map */\n';
    const request = compiledCssRequest({ key, root, file, resource: cssFile, name: cssFile, hash: 'none', out: 'x' });
    let imports = 0;
    let cacheable = true;
    const css = await new Promise<string>((resolve, reject) => {
      (vanillaCssLoader as unknown as (this: unknown, source: string) => void).call(
        {
          query: `?${cssQueryIn(request)}`,
          resourcePath: cssFile,
          _compiler: {},
          importModule: async () => {
            imports++;
          },
          cacheable: (v = true) => {
            cacheable = v;
          },
          async: () => (err: Error | null, out?: string) => (err ? reject(err) : resolve(out ?? '')),
        },
        source,
      );
    });
    expect(css).toBe('.k_a { color: red; }\n\n');
    expect(imports).toBe(0);
    expect(cacheable).toBe(false);
  });

  test('warns when the scope no longer produces CSS', async () => {
    const c = call('gone', evalResult([]));
    expect(await c.out).toBe('');
    expect(c.warnings.map(String).join('\n')).toMatch(
      /src\/x\.css\.ts produced no CSS for file scope "src\/x\.css\.ts"/,
    );
  });
});

describe('loader options from EnvironmentStore', () => {
  const debugKey = 'unit-loader-debug';
  const shortKey = 'unit-loader-short';
  let root: string;
  let file: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 've-loader-opts-'));
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    file = path.join(root, 'src/card.css.ts');
    fs.writeFileSync(file, 'export const box = "x";\n');
    const req = createRequire(path.join(process.cwd(), 'package.json'));
    req('@vanilla-extract/css/transformCss');
    req('@vanilla-extract/css/adapter');
    environmentStores()[debugKey] = {
      identifiers: 'debug',
      root,
      packageName: 'my-pkg',
      require: req,
      requireExternal: createRequire(path.join(root, 'package.json')),
    };
    environmentStores()[shortKey] = {
      identifiers: 'short',
      root,
      packageName: 'my-pkg',
      require: req,
      requireExternal: createRequire(path.join(root, 'package.json')),
    };
  });

  afterAll(() => {
    delete environmentStores()[debugKey];
    delete environmentStores()[shortKey];
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  const runLoader = (opts: LoaderOptions, source: string, resourcePath = file, result?: EvalResult) => {
    const compiler = {};
    return new Promise<string>((resolve, reject) => {
      (loader as unknown as (this: unknown, source: string) => void).call(
        {
          getOptions: () => opts,
          resourcePath,
          resource: resourcePath,
          _compiler: compiler,
          importModule: async () => result,
          async: () => (err: Error | null, code?: string) => (err ? reject(err) : resolve(code ?? '')),
        },
        source,
      );
    });
  };

  test('scoped mode reads root, packageName, and debug flag from EnvironmentStore', async () => {
    const src = 'import { style } from "@vanilla-extract/css";\nexport const box = style({ color: "red" });\n';
    const debugOut = await runLoader({ mode: 'scoped', key: debugKey }, src);
    expect(debugOut).toContain('setFileScope("src/card.css.ts", "my-pkg")');
    expect(debugOut).toContain('__ve_register(');

    const shortOut = await runLoader({ mode: 'scoped', key: shortKey }, src);
    expect(shortOut).toContain('setFileScope("src/card.css.ts", "my-pkg")');
    expect(shortOut).not.toContain('__ve_register(');
  });

  test('main mode reads root/packageName from store and passes scope resource to cssRequest', async () => {
    const icon = path.join(root, 'src/icon.png');
    const marker = assetMarker(icon);
    const result: EvalResult = {
      collector: {
        css: [
          {
            css: { type: 'local', selector: '.card_box', rule: { background: `url(${marker})` } },
            fileScope: { filePath: 'src/card.css.ts', packageName: 'my-pkg' },
          },
          {
            css: { type: 'local', selector: '.card_btn', rule: { mask: `url(${marker})` } },
            fileScope: { filePath: 'src/card.css.ts', packageName: 'my-pkg' },
          },
        ],
        localClassNames: [],
        composed: [],
        used: [],
      },
      registry: [],
      exportsNs: {
        box: 'card_box',
        bg: `url(${marker})`,
      },
    };
    const existsSpy = rs.spyOn(fs, 'existsSync');
    try {
      const code = await runLoader(
        { mode: 'main', key: shortKey, outputCss: true },
        'export const box = 1; export const bg = "";',
        file,
        result,
      );
      expect(code).toContain('card.css.ts.vanilla.css');
      expect(code).toContain('import __ve_asset_0 from ');
      expect(code).not.toContain('scope=src');
      // One fs.existsSync check for the scope across evaluateStyleFile + cssRequest.
      expect(existsSpy.mock.calls.filter(([p]) => p === file)).toHaveLength(1);
    } finally {
      existsSpy.mockRestore();
    }
  });
});

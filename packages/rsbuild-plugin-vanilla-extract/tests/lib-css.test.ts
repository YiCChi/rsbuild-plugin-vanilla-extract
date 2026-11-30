// Rslib bundleless output (lib-css.ts): naming, detection, which scopes a style file
// imports, the externals, the loader that runs ahead of the CSS extraction loader, and
// the output checks. Plus css-modules.ts (vanilla-extract CSS is never a CSS Module).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { rspack } from '@rsbuild/core';
import { describe, expect, test } from '@rstest/core';

import { CSS_LOADER } from '../src/constants';
import { autoWithout, guardCssModules } from '../src/css-modules';
import { cssQueryIn, cssRequest } from '../src/css-request';
import type { ExternalData } from '../src/externals';
import libCssLoader, {
  assembleLibCssImports,
  collidingFiles,
  compiledCssFile,
  compiledCssId,
  cssImportsOf,
  dtsShim,
  foreignCssFile,
  LibEntries,
  libCssExternal,
  libCssFile,
  libCssImports,
  libCssRootDir,
  libEntries,
  libExternalResult,
  libJsName,
  linkedStyleFile,
  missingImports,
  outputPathOf,
  pitch,
  redirectedStyleModule,
  relativeImport,
  sharedCssMap,
  styleModuleImportsOf,
  virtualRequestRanges,
} from '../src/lib-css';

describe('file names', () => {
  test('the CSS file of a style file: `.css.<ext>` becomes `_css.css`', () => {
    expect(libCssFile(path.join('/p', 'src/button.css.ts'))).toBe(path.join('/p', 'src/button_css.css'));
    for (const ext of ['tsx', 'js', 'mjs', 'cts'])
      expect(libCssFile(path.join('/p', `src/a.css.${ext}`))).toBe(path.join('/p', 'src/a_css.css'));
    expect(libCssFile(path.join('/p', 'src/a.b.css.ts'))).toBe(path.join('/p', 'src/a.b_css.css'));
  });

  test('JS of a style file: `<name>_css`, outside every vanilla-extract integration’s filter', () => {
    const filter = /\.css\.(js|cjs|mjs|jsx|ts|tsx)(\?used)?$/; // @vanilla-extract/integration's cssFileFilter
    expect(libJsName('button/button.css')).toBe('button/button_css');
    expect(filter.test(`${libJsName('button/button.css')}.js`)).toBe(false);
    expect(libJsName('index')).toBe('index');
    expect(libJsName('__rslib_css__/a')).toBe('__rslib_css__/a');
  });

  test('never `<name>.css` (extensionless imports of the JS) nor `*.vanilla.css` (the Vite plugin)', () => {
    const out = libCssFile('/p/src/button.css.ts');
    expect(path.basename(out)).not.toBe('button.css');
    expect(out).not.toMatch(/\.vanilla\.css$/);
  });

  test('a scope no entry emits: one stable file under _vanilla-extract/, named by the scope', () => {
    const a = foreignCssFile({ filePath: 'outside/base.css.ts', packageName: 'kit' }, '/p/src');
    expect(a).toMatch(
      new RegExp(`^${path.join('/p/src', '_vanilla-extract', 'base-').replace(/[\\/]/g, '[\\\\/]')}\\w+_css\\.css$`),
    );
    expect(foreignCssFile({ filePath: 'outside/base.css.ts', packageName: 'kit' }, '/p/src')).toBe(a);
    expect(foreignCssFile({ filePath: 'other/base.css.ts', packageName: 'kit' }, '/p/src')).not.toBe(a);
    expect(foreignCssFile({ filePath: 'outside/base.css.ts', packageName: 'lib' }, '/p/src')).not.toBe(a);
  });

  test('relative import specifiers', () => {
    expect(relativeImport('/p/src/card', '/p/src/card/card_css.css')).toBe('./card_css.css');
    expect(relativeImport('/p/src/card', '/p/src/theme/theme_css.css')).toBe('../theme/theme_css.css');
    expect(relativeImport('C:\\app\\src', 'D:\\assets\\logo_css.css', path.win32)).toBe('D:/assets/logo_css.css');
  });

  test('Rslib’s redirected imports of style modules follow the JS name; CSS and other modules stay', () => {
    expect(redirectedStyleModule('./button/button.css.js', '/p/src/button/button.css.ts')).toBe(
      './button/button_css.js',
    );
    expect(redirectedStyleModule('../a.css.cjs', '/p/src/a.css.ts')).toBe('../a_css.cjs');
    expect(redirectedStyleModule('./button.css', '/p/src/button.css.ts')).toBe('./button_css');
    expect(redirectedStyleModule('./reset.css', '/p/src/reset.css')).toBe('./reset.css');
    expect(redirectedStyleModule('./x.css', '/p/src/x.css.less')).toBe('./x.css');
    expect(redirectedStyleModule('./button.js', '/p/src/button.ts')).toBe('./button.js');
    expect(redirectedStyleModule('./button.css.js', undefined)).toBe('./button.css.js');
    expect(redirectedStyleModule('pkg/a.css.js', '/n/pkg/a.css.js')).toBe('pkg/a.css.js');
  });

  test('copies of compiled output CSS files: named by package, path and content, not by where they are', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-compiled-css-'));
    try {
      const write = (rel: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), text);
      };
      for (const at of ['a', 'b', 'c']) {
        write(`${at}/node_modules/ui-kit/package.json`, JSON.stringify({ name: 'ui-kit' }));
        // No name (a `type` marker): not the package root.
        write(`${at}/node_modules/ui-kit/dist/package.json`, JSON.stringify({ type: 'module' }));
      }
      write('c/node_modules/ui-kit/package.json', JSON.stringify({ name: 'other-kit' }));
      const css = '.x{color:red}';
      const copy = (at: string, rel = 'dist/button.css.js.vanilla.css', text = css) =>
        compiledCssFile(path.join(dir, at, 'node_modules/ui-kit', rel), text, '/lib/src', '/lib');
      const a = copy('a');
      expect(a).toMatch(/^[\\/]lib[\\/]src[\\/]_vanilla-extract[\\/]button-\w+_css\.css$/);
      // The same file of the same package elsewhere: the same copy.
      expect(copy('b')).toBe(a);
      // Another package, another path, other content (another version): another copy.
      expect(copy('c')).not.toBe(a);
      expect(copy('a', 'dist/assets/button-x1.css')).toMatch(/[\\/]button-x1-\w+_css\.css$/);
      expect(copy('a', 'dist/assets/button-x1.css')).not.toBe(a);
      expect(copy('a', undefined, '.x{color:blue}')).not.toBe(a);
      // The map source of a copy: the same from every install location.
      const id = (at: string) =>
        compiledCssId(path.join(dir, at, 'node_modules/ui-kit/dist/button.css.js.vanilla.css'), dir);
      expect(id('a')).toBe('ui-kit/dist/button.css.js.vanilla.css');
      expect(id('b')).toBe(id('a'));
      expect(id('c')).toBe('other-kit/dist/button.css.js.vanilla.css');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('source files that would collide with the output names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-collide-'));
    try {
      fs.writeFileSync(path.join(dir, 'button.css.ts'), '');
      expect(collidingFiles(path.join(dir, 'button.css.ts'))).toEqual([]);
      fs.writeFileSync(path.join(dir, 'button_css.scss'), '');
      fs.writeFileSync(path.join(dir, 'button_css.ts'), '');
      expect(collidingFiles(path.join(dir, 'button.css.ts'))).toEqual([
        path.join(dir, 'button_css.scss'),
        path.join(dir, 'button_css.ts'),
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('detecting the output root', () => {
  const LOADER = '/x/node_modules/@rslib/core/dist/libCssExtractLoader.js';
  test('Rslib’s CSS extraction loader in the CSS rules gives the root of the output tree', () => {
    const rules = [
      { test: /\.ts$/, use: [{ loader: 'builtin:swc-loader' }] },
      {
        test: /\.css$/,
        oneOf: [
          { resourceQuery: /raw/, type: 'asset/source' },
          { use: [{ loader: LOADER, options: { rootDir: '/p/src', auto: true } }, { loader: '/x/css-loader.js' }] },
        ],
      },
    ];
    expect(libCssRootDir(rules)).toBe('/p/src');
    expect(libCssRootDir([{ rules: [{ loader: LOADER.replace('.js', '.mjs'), options: { rootDir: '/q' } }] }])).toBe(
      '/q',
    );
  });

  test('bundle mode, style injection, no CSS rules: none', () => {
    const extract = '/x/node_modules/@rspack/core/dist/cssExtractLoader.js';
    expect(libCssRootDir([{ test: /\.css$/, use: [{ loader: extract }, { loader: '/x/css-loader.js' }] }])).toBe(
      undefined,
    );
    expect(libCssRootDir([{ use: [{ loader: LOADER }] }])).toBe(undefined);
    expect(libCssRootDir(undefined)).toBe(undefined);
  });

  test('the entries of a compilation, from the entry option (Rslib: an async function), once per compilation', async () => {
    let calls = 0;
    const compiler = {
      options: {
        context: '/p',
        entry: async () => {
          calls++;
          return { 'a.css': { import: ['/p/src/a.css.ts'] }, b: { import: ['./src/b.ts'] }, c: 'pkg' };
        },
      },
    };
    const compilation = {};
    const ctx = { _compiler: compiler, _compilation: compilation } as unknown as Parameters<typeof libEntries>[0];
    const entries = await libEntries(ctx);
    expect(entries.get('/p/src/a.css.ts')).toBe(path.resolve('/p/src/a.css.ts'));
    expect(entries.get('/p/src/b.ts')).toBe(path.resolve('/p/src/b.ts'));
    expect(entries.get('/p', 'pkg')).toBe(undefined);
    await libEntries(ctx);
    expect(calls).toBe(1);
    await libEntries({ ...ctx, _compilation: {} } as typeof ctx);
    expect(calls).toBe(2);
  });
});

describe('which scopes a style file links to', () => {
  // Resolved: on Windows, '/p' has no drive, and the paths below must name one file.
  const root = path.resolve('/p');
  const entries = new LibEntries(
    ['src/theme.css.ts', 'src/button/button.css.ts', 'src/plain.ts'].map((f) => [
      path.resolve(root, f),
      path.resolve(root, f),
    ]),
  );
  const ctx = {
    file: path.join(root, 'src/button/button.css.ts'),
    root,
    packageName: 'kit',
    rootDir: path.join(root, 'src'),
    entries,
  };
  const scope = (filePath: string, packageName = 'kit') => ({ filePath, packageName });

  test('another style file that is an entry: its own entry emits its CSS', () => {
    expect(linkedStyleFile(scope('src/theme.css.ts'), ctx)).toBe(path.join(root, 'src/theme.css.ts'));
  });

  test('the file’s own scope, style files that are not entries, other packages: not linked', () => {
    expect(linkedStyleFile(scope('src/button/button.css.ts'), ctx)).toBe(undefined);
    expect(linkedStyleFile(scope('outside/fonts.css.ts'), ctx)).toBe(undefined);
    expect(linkedStyleFile(scope('src/left-out.css.ts'), ctx)).toBe(undefined);
    expect(linkedStyleFile(scope('src/plain.ts'), ctx)).toBe(undefined);
    expect(linkedStyleFile(scope('src/theme.css.ts', 'other-lib'), ctx)).toBe(undefined);
    expect(linkedStyleFile({ filePath: 'src/theme.css.ts' }, ctx)).toBe(undefined);
  });

  test('one import per scope with CSS, in scope order; scopes without an entry emitted by this file', () => {
    const fonts = { fileScope: scope('outside/fonts.css.ts'), css: 'html{line-height:1.5}' };
    const theme = { fileScope: scope('src/theme.css.ts'), css: '.t{--a:1}' };
    const own = { fileScope: scope('src/button/button.css.ts'), css: '.b{color:red}' };
    const empty = { fileScope: scope('src/empty.css.ts'), css: ' ' };
    expect(libCssImports([fonts, theme, empty, own], ctx)).toEqual([
      { cssFile: foreignCssFile(fonts.fileScope, ctx.rootDir), emit: fonts },
      { cssFile: path.join(root, 'src/theme_css.css') },
      { cssFile: path.join(root, 'src/button/button_css.css'), emit: own },
    ]);
    expect(
      libCssImports(
        [
          { ...theme, css: '' },
          { ...own, css: '' },
        ],
        ctx,
      ),
    ).toEqual([]);
  });
});

describe('externals of bundleless environments', () => {
  const data = (request: string, issuer: string, resolved?: string): ExternalData =>
    ({
      request,
      context: '/p/src',
      contextInfo: { issuer },
      getResolve: () => async () => resolved ?? false,
    }) as unknown as ExternalData;
  const first = (d: ExternalData) =>
    new Promise<unknown>((resolve) =>
      (libCssExternal as (d: ExternalData, cb: (e?: unknown, r?: unknown) => void) => void)(d, (_, r) => resolve(r)),
    );

  test('the CSS imports of style modules are external as written (whatever cssModules.auto says)', async () => {
    expect(await first(data('../theme/theme_css.css', '/p/src/a/a.css.ts'))).toBe('../theme/theme_css.css');
    expect(await first(data('./_vanilla-extract/b-x_css.css', '/p/src/a.css.ts'))).toBe(
      './_vanilla-extract/b-x_css.css',
    );
    expect(await first(data('./theme_css.css', '/p/src/index.ts'))).toBe(undefined);
    expect(await first(data('./theme.css', '/p/src/a.css.ts'))).toBe(undefined);
  });

  test('redirected imports of style modules are renamed; the rest as Rslib returned them', async () => {
    expect(await libExternalResult(data('./a.css', '/p/src/index.ts', '/p/src/a.css.ts'), './a.css.js')).toBe(
      './a_css.js',
    );
    expect(await libExternalResult(data('./r.css', '/p/src/index.ts', '/p/src/r.css'), './r.css')).toBe('./r.css');
    expect(await libExternalResult(data('./a', '/p/src/index.ts', '/p/src/a.ts'), './a.js')).toBe('./a.js');
    expect(await libExternalResult(data('react', '/p/src/index.ts'), 'react')).toBe('react');
    expect(await libExternalResult(data('./b_css.css', '/p/src/b.css.ts'), './b_css.css')).toBe('./b_css.css');
  });
});

describe('the loader ahead of the CSS extraction loader (Rslib builds)', () => {
  const resource = path.join('/p', 'src/card/card.css.ts');
  const STUB = '// extracted by LIB_CSS_EXTRACT_LOADER\nimport "./card.css.css"\nexport {};';
  // The main loader's request for a scope `card.css.ts` emits, as in bundleless output.
  const cardRequest = (
    fileScope = { filePath: 'src/card/card.css.ts', packageName: 'app' },
    out = 'card/card_css.css',
  ) => cssRequest({ key: 'k', root: '/p', packageName: 'app', file: resource, fileScope, hash: 'h', resource, out });
  // The query of the plugin's CSS loader in a request, as the loader context has it.
  const cssQueryOf = (request: string): string => `?${cssQueryIn(request)}`;
  const run = ({
    emits = [] as Array<[string, string]>,
    request = `${resource}.webpack[javascript/auto]!=!!!/x/css-loader.js!${resource}`,
    options = { rootDir: path.join('/p', 'src') } as { rootDir?: string; root?: string },
    cssQuery = cssQueryOf(cardRequest()),
    stub = STUB,
    virtual = true,
  } = {}) => {
    const emitted: Array<[string, unknown]> = [];
    const requested: string[] = [];
    const ctx = {
      resourcePath: resource,
      rootContext: '/p',
      data: {},
      loaders: [
        { path: '/x/lib-css.js', query: '' },
        virtual ? { path: CSS_LOADER, query: cssQuery } : { path: '/x/css-loader/index.js', query: '' },
      ],
      getOptions: () => options,
      emitFile: (name: string, content: unknown) => emitted.push([name, content]),
      importModule: (req: string) => {
        requested.push(req);
        return Promise.resolve({});
      },
    };
    (pitch as unknown as (this: typeof ctx) => void).call(ctx);
    // What the extraction loader's pitch does with the shared loader context.
    void ctx.importModule(request);
    for (const [name, content] of emits) ctx.emitFile(name, content);
    let out: string | Error;
    try {
      out = (libCssLoader as unknown as (this: typeof ctx, s: string) => string).call(ctx, stub);
    } catch (e) {
      out = e as Error;
    }
    return { emitted, requested, stub: out };
  };

  test('whatever the extraction loader names the CSS and its map, they get the module’s name; the stub is emptied', () => {
    const r = run({
      emits: [
        ['./card/card.css.css', '.a{}\n/*# sourceMappingURL=card.css.css.map */'],
        ['./card/card.css.css.map', '{}'],
      ],
    });
    expect(r.emitted).toEqual([
      ['card/card_css.css', '.a{}\n/*# sourceMappingURL=card_css.css.map */'],
      ['card/card_css.css.map', '{}'],
    ]);
    expect(r.stub).toBe('export {};');
    // Rslib 1.0.5 named `app.ts-old/x.css.ts` `app..css-old/x.css.ts`.
    expect(run({ emits: [['./app..css-old/card.css.ts', '.a{}']] }).emitted).toEqual([['card/card_css.css', '.a{}']]);
  });

  test('the CSS goes to the output path the main loader put in the request (`out`)', () => {
    const r = run({
      emits: [['./x.css', '.c{}']],
      cssQuery: cssQueryOf(cardRequest(undefined, 'linked/card_css.css')),
    });
    expect(r.emitted).toEqual([['linked/card_css.css', '.c{}']]);
  });

  test('a scope without an entry: its source map names the scope’s source, not the emitting style file', () => {
    const rootDir = path.join('/p', 'src');
    const fileScope = { filePath: 'outside/base.css.ts', packageName: 'kit' };
    const target = path.posix.relative('/p/src', foreignCssFile(fileScope, rootDir).split(path.sep).join('/'));
    const map = {
      version: 3,
      sources: ['webpack://app/./src/card/card.css.ts'],
      sourceRoot: '',
      file: 'x',
      mappings: '',
    };
    const r = run({
      options: { rootDir, root: '/p' },
      emits: [
        ['./card/card.css.css', '.b{}\n/*# sourceMappingURL=card.css.css.map */'],
        ['./card/card.css.css.map', JSON.stringify(map)],
      ],
      cssQuery: cssQueryOf(cardRequest(fileScope, target)),
    });
    const base = path.posix.basename(target);
    expect(r.emitted.map(([name]) => name)).toEqual([target, `${target}.map`]);
    expect(r.emitted[0]?.[1]).toBe(`.b{}\n/*# sourceMappingURL=${base}.map */`);
    // Relative to the map in the output directory (no compiler here: rootDir).
    expect(JSON.parse(r.emitted[1]?.[1] as string)).toEqual({
      version: 3,
      sources: ['../../outside/base.css.ts'],
      mappings: '',
    });
  });

  test('a bundleless request without `out`: an error, not a guessed path', () => {
    expect(() => run({ cssQuery: '?key=k&hash=h' })).toThrow(/malformed virtual CSS request: \?key=k&hash=h/);
    // Bundle mode never reads it.
    expect(run({ cssQuery: '?key=k&hash=h', options: {} }).stub).toBe(STUB);
  });

  test('builds the extracted CSS under the virtual CSS module’s name, so url() assets get CSS issuers', () => {
    expect(run().requested).toEqual([
      `${resource}.vanilla.css.webpack[javascript/auto]!=!!!/x/css-loader.js!${resource}`,
    ]);
    const rspack = `${resource}.rspack[javascript/auto]!=!!!/x/css-loader.js!${resource}`;
    expect(run({ request: rspack }).requested).toEqual([rspack.replace('.rspack[', '.vanilla.css.rspack[')]);
    expect(run({ request: '/other/request' }).requested).toEqual(['/other/request']);
    expect(run({ request: `${resource}?x` }).requested).toEqual([`${resource}?x`]);
  });

  test('empty CSS (the stub imports nothing): an empty file, so the style module’s import resolves', () => {
    expect(run({ stub: '// extracted\nexport {};' }).emitted).toEqual([['card/card_css.css', '']]);
  });

  test('a stub importing a CSS file the loader did not see emitted: an error, not an empty file', () => {
    const r = run();
    expect(r.stub).toBeInstanceOf(Error);
    expect(String(r.stub)).toMatch(/cannot be placed at card\/card_css\.css/);
    expect(r.emitted).toEqual([]);
  });

  test('a real .vanilla.css file (a library built by another integration): left to the extraction loader', () => {
    const rspack = `${resource}.rspack[javascript/auto]!=!!!/x/css-loader.js!${resource}`;
    const r = run({ request: rspack, virtual: false, emits: [['./card/card.css.css', '.a{}']] });
    expect(r.requested).toEqual([rspack]);
    expect(r.emitted).toEqual([['./card/card.css.css', '.a{}']]);
    expect(r.stub).toBe(STUB);
  });

  test('bundle mode (no rootDir): only the extraction module is renamed; files and stub as they are', () => {
    const rspack = `${resource}.rspack[javascript/auto]!=!!!/x/css-loader.js!${resource}`;
    const r = run({ request: rspack, options: {}, emits: [['static/css/index.css', '.a{}']] });
    expect(r.requested).toEqual([rspack.replace('.rspack[', '.vanilla.css.rspack[')]);
    expect(r.emitted).toEqual([['static/css/index.css', '.a{}']]);
    expect(r.stub).toBe(STUB);
  });
});

describe('output checks', () => {
  test('imports the output cannot satisfy: CSS files of style modules, style modules of any JS', () => {
    const assets = new Map([
      ['button/button_css.js', 'import "../theme/theme_css.css";\nimport "./button_css.css";'],
      ['button/button_css.css', ''],
      ['a_css.cjs', 'require("./_vanilla-extract/x_css.css")'],
      ['theme/theme_css.css', ''],
      // Not a style module: its CSS imports are the user's.
      ['button/button.js', 'import "./mine_css.css";\nimport { b } from "./button_css.js";'],
      // `output.filename` replaced behind the plugin's back: `button.css.js` was emitted.
      [
        'index.js',
        'export { b } from "./button/button_css.js";\nexport * from "./a_css";\nexport * from "./gone_css";',
      ],
    ]);
    expect(missingImports(assets)).toEqual([
      ['a_css.cjs', './_vanilla-extract/x_css.css'],
      ['index.js', './gone_css'],
    ]);
    expect(missingImports(new Map([['index.js', 'export * from "./button/button_css.js";']]))).toEqual([
      ['index.js', './button/button_css.js'],
    ]);
    expect(cssImportsOf('import"./a_css.css";require( "../b_css.css" );import "./c.css"')).toEqual([
      './a_css.css',
      '../b_css.css',
    ]);
    expect(
      styleModuleImportsOf('import{a}from"./a_css.js";require("../b_css.cjs");import("./c_css");import "./d.js"'),
    ).toEqual(['./a_css.js', '../b_css.cjs', './c_css']);
  });

  // The ranges applied as the output plugin applies them (a ReplaceSource's end is inclusive).
  const stripVirtualRequests = (js: string): string => {
    const replaced = new rspack.sources.ReplaceSource(new rspack.sources.RawSource(js));
    for (const [start, end] of virtualRequestRanges(js)) replaced.replace(start, end - 1, '');
    return String(replaced.source());
  };

  test('comments naming virtual CSS modules lose the request (build paths, environment key)', () => {
    const js =
      ';// CONCATENATED MODULE: ./src/a.css.ts.vanilla.css!=!../../node_modules/x/css-loader.js?key=abc&hash=h!./src/a.css.ts\nconst a = 1;';
    const start = js.indexOf('!=!');
    expect(virtualRequestRanges(js)).toEqual([[start, js.indexOf('\n')]]);
    expect(virtualRequestRanges('// CONCATENATED MODULE: ./src/a.css\nconst a = 1;')).toEqual([]);
    expect(stripVirtualRequests(js)).toBe(';// CONCATENATED MODULE: ./src/a.css.ts.vanilla.css\nconst a = 1;');
  });

  test('… also when paths have spaces, and with CRLF line ends', () => {
    const js = [
      ';// CONCATENATED MODULE: ./src/my button.css.ts.vanilla.css!=!/Users/Jane Doe/my lib/node_modules/x/css-loader.js?key=abc&file=%2FUsers%2FJane Doe!./src/my button.css.ts',
      'const a = 1;',
      '// CONCATENATED MODULE: ./b.css.ts.vanilla.css!=!C:\\Users\\Jane Doe\\x\\css-loader.js?key=k!./b.css.ts\r',
      'const b = 2;',
    ].join('\n');
    const ranges = virtualRequestRanges(js);
    expect(ranges.length).toBe(2);
    // The CR stays: the request ends before the line end, whatever it is.
    expect(js.slice(...(ranges[1] as [number, number])).endsWith('!./b.css.ts')).toBe(true);
    expect(stripVirtualRequests(js)).toBe(
      [
        ';// CONCATENATED MODULE: ./src/my button.css.ts.vanilla.css',
        'const a = 1;',
        '// CONCATENATED MODULE: ./b.css.ts.vanilla.css\r',
        'const b = 2;',
      ].join('\n'),
    );
  });

  test('declaration shims for `<name>_css.js`: what the source’s declarations declare', () => {
    expect(dtsShim('button/button_css.js', false)).toBe('export * from "./button.css.js";\n');
    expect(dtsShim('a_css.cjs', true)).toBe('export * from "./a.css.cjs";\nexport { default } from "./a.css.cjs";\n');
  });

  test('the source map of a shared CSS file names its source, whoever emits it', () => {
    const a = sharedCssMap(
      JSON.stringify({ version: 3, sources: ['webpack://kit/./src/a.css.ts'], sourceRoot: '', mappings: 'AAAA' }),
      '../../outside/base.css.ts',
    );
    const b = sharedCssMap(
      JSON.stringify({
        version: 3,
        file: 'b/b_css.css',
        sources: ['webpack://kit/./src/b/b.css.ts'],
        mappings: 'AAAA',
      }),
      '../../outside/base.css.ts',
    );
    expect(a).toBe(b);
    expect(JSON.parse(a as string).sources).toEqual(['../../outside/base.css.ts']);
    expect(JSON.parse(a as string).file).toBe(undefined);
    expect(sharedCssMap('not json', 'x.css.ts')).toBe(undefined);
  });

  test('a style file reached through a symlinked directory: output where its entry names it', () => {
    const entries = new LibEntries([[path.resolve('/p/ext/x.css.ts'), path.resolve('/p/src/linked/x.css.ts')]]);
    expect(outputPathOf(path.resolve('/p/ext/x.css.ts'), entries)).toBe(path.resolve('/p/src/linked/x.css.ts'));
    expect(outputPathOf(path.resolve('/p/src/y.css.ts'), entries)).toBe(path.resolve('/p/src/y.css.ts'));
  });

  // The entry map on Windows, through path.win32 on every OS: Rspack's resource path and
  // the entry's realpath can differ in drive letter case and separators.
  describe('the entry map on Windows', () => {
    const win = path.win32;

    test('a file is found whatever the case and separators of its path', () => {
      const entries = new LibEntries([['D:\\p\\ext\\x.css.ts', 'D:\\p\\src\\linked\\x.css.ts']], win);
      expect(outputPathOf('D:\\p\\ext\\x.css.ts', entries)).toBe('D:\\p\\src\\linked\\x.css.ts');
      expect(outputPathOf('d:\\P\\Ext\\x.css.ts', entries)).toBe('D:\\p\\src\\linked\\x.css.ts');
      expect(outputPathOf('D:/p/ext/x.css.ts', entries)).toBe('D:\\p\\src\\linked\\x.css.ts');
      expect(outputPathOf('D:\\p\\src\\y.css.ts', entries)).toBe('D:\\p\\src\\y.css.ts');
      // One file: a second spelling replaces the first.
      entries.set('d:/p/ext/x.css.ts', 'D:\\p\\src\\other\\x.css.ts');
      for (const spelling of ['D:\\p\\ext\\x.css.ts', 'd:\\P\\Ext\\x.css.ts', 'D:/p/ext/x.css.ts'])
        expect(outputPathOf(spelling, entries)).toBe('D:\\p\\src\\other\\x.css.ts');
    });

    test('a scope of another style file links to that file’s entry', () => {
      const entries = new LibEntries(
        [
          ['C:/P/src/theme.css.ts', 'C:\\p\\src\\theme.css.ts'],
          ['C:/p/src/button/button.css.ts', 'C:\\p\\src\\button\\button.css.ts'],
        ],
        win,
      );
      const ctx = {
        file: 'C:\\p\\src\\button\\button.css.ts',
        root: 'C:\\p',
        packageName: 'kit',
        rootDir: 'C:\\p\\src',
        entries,
      };
      expect(linkedStyleFile({ filePath: 'src/theme.css.ts', packageName: 'kit' }, ctx)).toBe(
        'C:\\p\\src\\theme.css.ts',
      );
      expect(linkedStyleFile({ filePath: 'src/Theme.css.ts', packageName: 'kit' }, ctx)).toBe(
        'C:\\p\\src\\theme.css.ts',
      );
      expect(linkedStyleFile({ filePath: 'src/left-out.css.ts', packageName: 'kit' }, ctx)).toBe(undefined);
      expect(linkedStyleFile({ filePath: 'src/theme.css.ts', packageName: 'other' }, ctx)).toBe(undefined);
    });
  });
});

describe('vanilla-extract CSS is never a CSS Module', () => {
  test('`auto` RegExps and functions leave virtual CSS modules and `_css.css` files out', () => {
    const re = autoWithout(/\.css$/) as (p: string, q?: string, f?: string) => boolean;
    expect(re('/p/a.css')).toBe(true);
    expect(re('/p/a.css.ts.vanilla.css')).toBe(false);
    expect(re('/p/a.css.ts.vanilla.css?x')).toBe(false);
    expect(re('/p/dist/a_css.css')).toBe(false);
    // What css-loader sees of a virtual CSS module in an Rsbuild app: its resource.
    const all = autoWithout(/[\\/]src[\\/]/) as (p: string) => boolean;
    expect(all('/p/src/a.module.css')).toBe(true);
    for (const ext of ['ts', 'tsx', 'js', 'mjs', 'cts']) expect(all(`/p/src/a.css.${ext}`)).toBe(false);
    const fn = autoWithout((p: string) => p.endsWith('.css')) as (p: string, q: string, f: string) => boolean;
    expect(fn('/p/a.css', '', '')).toBe(true);
    expect(fn('/p/a.css.ts.vanilla.css', '', '')).toBe(false);
    expect(autoWithout(true)).toBe(true);
    expect(autoWithout(false)).toBe(false);
    expect(autoWithout(fn)).toBe(fn);
    const undef = autoWithout(undefined) as (p: string) => boolean;
    expect(undef('/p/a.css')).toBe(true);
    expect(undef('/p/a.css.ts.vanilla.css')).toBe(false);
    expect(undef('/p/dist/a_css.css')).toBe(false);
    expect(undef('/p/src/a.css.ts')).toBe(false);
    expect(autoWithout(undef)).toBe(undef);
  });

  test('every css-loader of the rules gets the guard', () => {
    const options = { modules: { auto: /\.css$/, localIdentName: '[hash]' } };
    const rules = [{ test: /\.css$/, oneOf: [{ use: [{ loader: '/x/compiled/css-loader/index.js', options }] }] }];
    expect(guardCssModules(rules)).toBe(1);
    expect(typeof options.modules.auto).toBe('function');
    expect(guardCssModules(rules)).toBe(0);
    expect(
      guardCssModules([{ use: [{ loader: '/x/css-loader/index.js', options: { modules: { auto: true } } }] }]),
    ).toBe(0);
    expect(guardCssModules([{ use: [{ loader: '/x/css-loader/index.js', options: { modules: false } }] }])).toBe(0);
    expect(guardCssModules([{ use: [{ loader: '/x/css-loader/index.js', options: {} }] }])).toBe(0);
  });

  test('guards modules: true, modules: string, and modules objects without auto', () => {
    const boolOpts: { modules: unknown } = { modules: true };
    const strOpts: { modules: unknown } = { modules: 'local' };
    const noAutoOpts: { modules: { auto?: unknown; localIdentName: string } } = {
      modules: { localIdentName: '[hash]' },
    };
    const undefAutoOpts: { modules: { auto?: unknown } } = { modules: { auto: undefined } };
    const rules = [
      { use: [{ loader: '/x/css-loader/index.js', options: boolOpts }] },
      { use: [{ loader: '/x/css-loader/index.js', options: strOpts }] },
      { use: [{ loader: '/x/css-loader/index.js', options: noAutoOpts }] },
      { use: [{ loader: '/x/css-loader/index.js', options: undefAutoOpts }] },
    ];
    expect(guardCssModules(rules)).toBe(4);
    expect(boolOpts.modules).toEqual({ auto: expect.any(Function) });
    expect(strOpts.modules).toEqual({ mode: 'local', auto: expect.any(Function) });
    expect(typeof noAutoOpts.modules.auto).toBe('function');
    expect(typeof undefAutoOpts.modules.auto).toBe('function');
    expect(guardCssModules(rules)).toBe(0);
  });

  test('guards css-loader with loader+options shorthand, single-object use, and nested use arrays', () => {
    const shorthand = { modules: { auto: /\.css$/ } };
    const singleUse = { modules: { auto: /\.css$/ } };
    const nestedUse = { modules: { auto: /\.css$/ } };
    const rules = [
      { loader: '/x/css-loader/index.js', options: shorthand },
      { use: { loader: '/x/css-loader/index.js', options: singleUse } },
      { use: [[{ loader: '/x/css-loader/index.js', options: nestedUse }]] },
    ];
    expect(guardCssModules(rules as never)).toBe(3);
    expect(typeof shorthand.modules.auto).toBe('function');
    expect(typeof singleUse.modules.auto).toBe('function');
    expect(typeof nestedUse.modules.auto).toBe('function');
  });
});

describe('assembleLibCssImports', () => {
  test('records missing collision candidates, stores scope CSS, and handles compiled CSS', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-assemble-'));
    try {
      const root = dir;
      const rootDir = path.join(dir, 'src');
      const styleFile = path.join(rootDir, 'card.css.ts');
      const depCss = path.join(dir, 'node_modules/pkg/dist/dep.css');
      fs.mkdirSync(path.dirname(styleFile), { recursive: true });
      fs.mkdirSync(path.dirname(depCss), { recursive: true });
      fs.writeFileSync(styleFile, '');
      fs.writeFileSync(depCss, '.dep{color:blue}\n/*# sourceMappingURL=dep.css.map */');

      const entries = new LibEntries([[styleFile, styleFile]]);
      const lib = { file: styleFile, root, packageName: 'kit', rootDir, entries };
      const stored = new Map<string, string>();
      const deps: string[] = [];
      const missing: string[] = [];
      const ctx = {
        addDependency: (f: string) => deps.push(f),
        addMissingDependency: (f: string) => missing.push(f),
      };

      const imports = assembleLibCssImports(
        ctx,
        [depCss, { fileScope: { filePath: 'src/card.css.ts', packageName: 'kit' }, css: '.card{color:red}' }],
        { key: 'k', lib, stored },
      );

      expect(deps).toEqual([depCss]);
      expect(missing.length).toBeGreaterThan(0);
      expect(stored.size).toBe(2);
      expect(imports[0]).toMatch(/^import "\.\/_vanilla-extract\/dep-\w+_css\.css";$/);
      expect(imports[1]).toContain('from=src%2Fcard.css.ts');
      expect(imports[2]).toBe('import "./card_css.css";');
      expect(imports[3]).toContain('out=card_css.css');

      fs.writeFileSync(path.join(rootDir, 'card_css.ts'), '');
      expect(() => assembleLibCssImports(ctx, [], { key: 'k', lib, stored })).toThrow(/Rename one of them/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// addFileScope / detectSyntax / declaredExportNames.
//
// Cases marked [upstream] are adapted from vanilla-extract
// `packages/integration/src/addFileScope.test.ts`. Differences from upstream:
// the ESM imports are aliased (`__ve_setFileScope`), the CJS binding is
// `__ve_fileScope`, the caller passes a root-relative posix path, and footers
// (the debug-name self registration) are appended after endFileScope().
import { describe, expect, test } from '@rstest/core';
import {
  addFileScope,
  declaredExportNames,
  detectSyntax,
  exportLocalNames,
  stripCommentsAndStrings,
} from '../src/file-scope';

const ESM_HEAD = [
  'import { setFileScope as __ve_setFileScope, endFileScope as __ve_endFileScope } from "@vanilla-extract/css/fileScope";',
  '__ve_setFileScope("app/app.css.ts", "my-package");',
].join('\n');
const CJS_HEAD = [
  'const __ve_fileScope = require("@vanilla-extract/css/fileScope");',
  '__ve_fileScope.setFileScope("app/app.css.ts", "my-package");',
].join('\n');
const base = { filePath: 'app/app.css.ts', packageName: 'my-package' };

describe('ESM', () => {
  test('[upstream] should add missing fileScope', () => {
    const source = "import {style} from '@vanilla-extract/css';\n\nexport const myStyle = style({});";
    expect(addFileScope({ ...base, source })).toBe(`${ESM_HEAD}\n${source}\n__ve_endFileScope();\n`);
  });

  test('[upstream] should update existing fileScope', () => {
    const source = [
      'import { setFileScope, endFileScope } from "@vanilla-extract/css/fileScope";',
      'setFileScope("some-weird-file", "some-weird-package");',
      "import {style} from '@vanilla-extract/css';",
      '',
      'export const myStyle = style({});',
      'endFileScope();',
    ].join('\n');
    expect(addFileScope({ ...base, source })).toBe(
      `${source.replace('setFileScope("some-weird-file", "some-weird-package")', 'setFileScope("app/app.css.ts", "my-package")')}\n`,
    );
  });

  test('[upstream] should update existing fileScope with newlines', () => {
    const source = [
      'import { setFileScope, endFileScope } from "@vanilla-extract/css/fileScope";',
      'setFileScope(',
      '  "some-weird-file",',
      '  "some-weird-package"',
      ');',
      "import {style} from '@vanilla-extract/css';",
      'export const myStyle = style({});',
      'endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source });
    expect(out).toContain('setFileScope("app/app.css.ts", "my-package");\nimport {style}');
    expect(out).not.toContain('some-weird');
  });

  test('[upstream] should handle namespaced filescope calls', () => {
    const source = [
      'import * as vanillaFileScope from "@vanilla-extract/css/fileScope";',
      'vanillaFileScope.setFileScope("some-weird-file");',
      "import {style} from '@vanilla-extract/css';",
      'export const myStyle = style({});',
      'vanillaFileScope.endFileScope();',
    ].join('\n');
    expect(addFileScope({ ...base, source })).toBe(
      `${source.replace('setFileScope("some-weird-file")', 'setFileScope("app/app.css.ts", "my-package")')}\n`,
    );
  });

  test('[upstream] should preserve non-template strings that contain newline characters', () => {
    const source = 'export const multiLineString = "\\nfoo\\n";';
    expect(addFileScope({ ...base, source })).toBe(`${ESM_HEAD}\n${source}\n__ve_endFileScope();\n`);
  });

  test('footer goes after endFileScope()', () => {
    const source = 'export const a = 1;';
    expect(addFileScope({ ...base, source, footer: 'FOOTER', cjsFooter: 'CJS_FOOTER' })).toBe(
      `${ESM_HEAD}\n${source}\n__ve_endFileScope();\nFOOTER`,
    );
  });

  test('missing packageName becomes ""', () => {
    expect(addFileScope({ filePath: 'a.css.ts', source: 'export {};' })).toContain(
      '__ve_setFileScope("a.css.ts", "");',
    );
  });
});

describe('CJS', () => {
  test('[upstream] should add missing fileScope', () => {
    const source =
      "const _css = require('@vanilla-extract/css');\n\nvar myStyle = _css.style({});\nexports.myStyle = myStyle;";
    expect(addFileScope({ ...base, source })).toBe(`${CJS_HEAD}\n${source}\n__ve_fileScope.endFileScope();\n`);
  });

  test('[upstream] should update existing fileScope', () => {
    const source = [
      'const __vanilla_filescope__ = require("@vanilla-extract/css/fileScope");',
      '__vanilla_filescope__.setFileScope("some-weird-file", "some-weird-package");',
      "const _css = require('@vanilla-extract/css');",
      'var myStyle = _css.style({});',
      'exports.myStyle = myStyle;',
      '__vanilla_filescope__.endFileScope();',
    ].join('\n');
    expect(addFileScope({ ...base, source, footer: 'ESM_FOOTER', cjsFooter: 'CJS_FOOTER' })).toBe(
      `${source.replace('setFileScope("some-weird-file", "some-weird-package")', 'setFileScope("app/app.css.ts", "my-package")')}\nCJS_FOOTER`,
    );
  });

  test('[upstream] should update existing fileScope with newlines', () => {
    const source = [
      'const __vanilla_filescope__ = require("@vanilla-extract/css/fileScope");',
      '__vanilla_filescope__.setFileScope(',
      '  "some-weird-file",',
      '  "some-weird-package"',
      ');',
      "const _css = require('@vanilla-extract/css');",
      'exports.myStyle = _css.style({});',
      '__vanilla_filescope__.endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source });
    expect(out).toContain('__vanilla_filescope__.setFileScope("app/app.css.ts", "my-package");\nconst _css');
    expect(out).not.toContain('some-weird');
  });

  test('[upstream] should preserve non-template strings that contain newline characters', () => {
    const source = 'exports.multiLineString =  "\\nfoo\\n";';
    expect(addFileScope({ ...base, source })).toBe(`${CJS_HEAD}\n${source}\n__ve_fileScope.endFileScope();\n`);
  });

  test('cjsFooter goes after endFileScope()', () => {
    const source = 'module.exports = { a: 1 };';
    expect(addFileScope({ ...base, source, footer: 'ESM_FOOTER', cjsFooter: 'CJS_FOOTER' })).toBe(
      `${CJS_HEAD}\n${source}\n__ve_fileScope.endFileScope();\nCJS_FOOTER`,
    );
  });

  test('a file with neither imports nor exports is treated as CJS', () => {
    expect(addFileScope({ ...base, source: 'globalThis.x = 1;' }).startsWith(CJS_HEAD)).toBe(true);
  });
});

describe('mixed ESM + CJS', () => {
  test('any ESM syntax: ESM wrapper and ESM footer (Rspack treats the file as an ES module)', () => {
    const source = "import { style } from '@vanilla-extract/css';\nmodule.exports.a = style({});";
    expect(detectSyntax(source)).toEqual({ hasESM: true, isMixed: true });
    expect(addFileScope({ ...base, source, footer: 'ESM_FOOTER', cjsFooter: 'CJS_FOOTER' })).toBe(
      `${ESM_HEAD}\n${source}\n__ve_endFileScope();\nESM_FOOTER`,
    );
  });

  test('require() in a comment does not make an ES module mixed', () => {
    // Shape of the reviewer's src3/mixed.css.ts.
    const source = [
      "import { style } from '@vanilla-extract/css';",
      '// Note: do not use require() in this file.',
      "export const box = style({ color: 'red' });",
    ].join('\n');
    expect(detectSyntax(source)).toEqual({ hasESM: true, isMixed: false });
    expect(addFileScope({ ...base, source, footer: 'ESM_FOOTER', cjsFooter: 'CJS_FOOTER' })).toBe(
      `${ESM_HEAD}\n${source}\n__ve_endFileScope();\nESM_FOOTER`,
    );
  });

  test('ESM keywords inside strings or comments do not make a CJS file ESM', () => {
    const source = [
      "const _css = require('@vanilla-extract/css');",
      '/* export const x = 1; */',
      'const note = \'import x from "y"\';',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
      'const tpl = `export default ${1}`;',
      'exports.a = _css.style({});',
    ].join('\n');
    expect(detectSyntax(source)).toEqual({ hasESM: false, isMixed: false });
    expect(addFileScope({ ...base, source, cjsFooter: 'CJS_FOOTER' })).toBe(
      `${CJS_HEAD}\n${source}\n__ve_fileScope.endFileScope();\nCJS_FOOTER`,
    );
  });
});

describe('pre-compiled vanilla-extract output', () => {
  test('re-points the scope of a library build to the importing project', () => {
    // Shape of the `node-modules-lib` case in docs/spike/verify.mjs.
    const source = [
      "import { setFileScope, endFileScope } from '@vanilla-extract/css/fileScope';",
      "import { style } from '@vanilla-extract/css';",
      "setFileScope('src/box.css.ts', 'fake-ve-lib');",
      "export const box = style({ color: 'rebeccapurple' });",
      'endFileScope();',
    ].join('\n');
    const out = addFileScope({
      source,
      filePath: 'node_modules/fake-ve-lib/box.css.js',
      packageName: 'app',
      footer: 'FOOTER',
    });
    expect(out).toBe(
      `${source.replace("setFileScope('src/box.css.ts', 'fake-ve-lib')", 'setFileScope("node_modules/fake-ve-lib/box.css.js", "app")')}\nFOOTER`,
    );
    // Not wrapped a second time.
    expect(out).not.toContain('__ve_setFileScope');
  });

  test('the first setFileScope call is re-pointed, later ones are not', () => {
    const source = [
      'import * as fs from "@vanilla-extract/css/fileScope";',
      'fs.setFileScope("a.css.ts", "x");',
      'fs.endFileScope();',
      'fs.setFileScope("b.css.ts", "x");',
      'fs.endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source });
    expect(out).toContain('fs.setFileScope("app/app.css.ts", "my-package");');
    expect(out).toContain('fs.setFileScope("b.css.ts", "x");');
  });
});

// mlly-style patterns with word boundaries, on source with comments and string
// contents blanked. What addFileScope uses is `hasESM`.
describe('detectSyntax', () => {
  test.each([
    ['import x from "y";', { hasESM: true, isMixed: false }],
    ['import{a}from"b"', { hasESM: true, isMixed: false }],
    ["import 'side-effect';", { hasESM: true, isMixed: false }],
    ['import * as ns from "y";', { hasESM: true, isMixed: false }],
    ['export const a = 1;', { hasESM: true, isMixed: false }],
    ['export * from "./a";', { hasESM: true, isMixed: false }],
    ['export{a}', { hasESM: true, isMixed: false }],
    ['export default 1;', { hasESM: true, isMixed: false }],
    ['export type T = 1;', { hasESM: true, isMixed: false }],
    ['console.log(import.meta.url);', { hasESM: true, isMixed: false }],
    ['const a = require("a");', { hasESM: false, isMixed: false }],
    ['exports.a = 1;', { hasESM: false, isMixed: false }],
    ["exports['a'] = 1;", { hasESM: false, isMixed: false }],
    ['module.exports = {};', { hasESM: false, isMixed: false }],
    ['const important = 1; const exported = 2;', { hasESM: false, isMixed: false }],
    ['const x = await import("y");', { hasESM: false, isMixed: false }],
    ['const x = 1;', { hasESM: false, isMixed: false }],
    ['export const a = require("a");', { hasESM: true, isMixed: true }],
    ['// export const a = 1;\nmodule.exports = {};', { hasESM: false, isMixed: false }],
    ['const s = "export const a"; exports.s = s;', { hasESM: false, isMixed: false }],
    ['const r = /// export const a/; exports.r = r;', { hasESM: false, isMixed: false }],
    ['const r = /["\']/; export const a = 1;', { hasESM: true, isMixed: false }],
    ['const half = a / 2; export const b = half / 3;', { hasESM: true, isMixed: false }],
  ])('%s', (source, expected) => {
    expect(detectSyntax(source)).toEqual(expected);
  });
});

describe('stripCommentsAndStrings', () => {
  test('keeps delimiters and line breaks, blanks contents', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(stripCommentsAndStrings('a = "x"; // c\nb = `t${1}`; /* m\n */ c = /r/g;')).toBe(
      'a = ""; \nb = ``;     \n    c = / /g;',
    );
  });
});

describe('declaredExportNames', () => {
  test('const / let / var / function / function* / class, in source order', () => {
    const source = [
      'export const a = 1;',
      'export let b;',
      'export var c = 2;',
      'export function d() {}',
      'export function* e() {}',
      'export class F {}',
    ].join('\n');
    expect(declaredExportNames(source)).toEqual(['a', 'b', 'c', 'd', 'e', 'F']);
  });

  test('array and object destructuring, with renames and defaults', () => {
    const source = [
      'export const [themeClass, vars] = createTheme({});',
      'export const { x, y: renamed, z = 1 } = obj;',
    ].join('\n');
    expect(declaredExportNames(source)).toEqual(['themeClass', 'vars', 'x', 'renamed', 'z']);
  });

  test('export lists, defaults and re-exports are not declarations', () => {
    const source = [
      'const root = style({});',
      'export { root as alias };',
      'export default style({});',
      'export * from "./other.css";',
      'export const real = 1;',
    ].join('\n');
    expect(declaredExportNames(source)).toEqual(['real']);
  });

  test('$ and _ in names', () => {
    expect(declaredExportNames('export const $a = 1; export const _b_ = 2;')).toEqual(['$a', '_b_']);
  });

  test('names a regex does not see (holes, nested patterns) are skipped, not guessed', () => {
    expect(declaredExportNames('export const [, second] = pair;')).toEqual(['second']);
  });
});

describe('exportLocalNames', () => {
  test('`export { a as b }`, `export { a as b, c }`, `export { a as default }`', () => {
    expect(exportLocalNames('const root = 1;\nexport { root as alias };')).toEqual({ alias: 'root' });
    expect(exportLocalNames('export { a as b, c };')).toEqual({ b: 'a' });
    expect(exportLocalNames('export {\n  a as default,\n  b as  c ,\n};')).toEqual({ default: 'a', c: 'b' });
  });

  test('re-exports, declarations, comments and strings do not count', () => {
    const source = [
      "export { x as y } from './other.css';",
      "export { p as q }from'./other.css';",
      'export const z = 1;',
      '// export { commented as out };',
      "const s = 'export { inString as out }';",
      'export { own };',
    ].join('\n');
    expect(exportLocalNames(source)).toEqual({});
  });
});

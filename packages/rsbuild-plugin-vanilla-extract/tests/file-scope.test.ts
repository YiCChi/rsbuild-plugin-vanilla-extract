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
  compiledCssImports,
  declaredExportNames,
  detectSyntax,
  exportLocalNames,
  hasDefaultExport,
  isCompiledStyleModule,
  moduleSpecifiers,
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
    // Shape of the `node-modules-lib` case of the M0 spike (`git show f718207:docs/spike/verify.mjs`).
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

// The lexer behind detectSyntax, declaredExportNames, exportLocalNames and
// hasDefaultExport (PR review 2.4): each case has real code after the tricky part, which
// must still be seen as code.
describe('lexing: template expressions, regex or division, line continuations', () => {
  /* biome-ignore-start lint/suspicious/noTemplateCurlyInString: JS source text under test. */
  test.each([
    [
      'a string with } and ` in a template expression',
      'const s = `${ "}" + "`" }`;\nexport const box = style({ color: "red" });',
    ],
    ['a comment with } and ` in a template expression', 'const s = `${ /* } ` */ 1 }`;\nexport const box = 1;'],
    ['a line comment in a template expression', 'const s = `${ 1 // } `\n}`;\nexport const box = 1;'],
    ['an object literal in a template expression', 'const s = `${ { a: "}" }.a }`;\nexport const box = 1;'],
    ['a nested template in a template expression', 'const s = `a${ `b${ "}" }c` }d`;\nexport const box = 1;'],
    ['a regex with ` in a template expression', 'const s = `${ /`/.source }`;\nexport const box = 1;'],
    ['division after a postfix ++', 'let x = 1; x++ / 2;\nexport const b = 1 / 2;'],
    ['division after a postfix --', 'let x = 1; x-- / 2;\nexport const b = 1 / 2;'],
    ['a regex after if (...)', 'if (ok) /"/.test(x);\nexport const a = 1;'],
    ['a regex after while (...)', 'while (ok) /"/.test(x);\nexport const a = 1;'],
    ['division after a call', 'const y = f(x) / "2".length;\nexport const a = 1;'],
    ['division after ]', 'const y = arr[0] / 2; const z = "/"; \nexport const a = 1;'],
    ['a regex after a prefix ++ operand', 'let y = ++x / 2; const s = "/";\nexport const a = 1;'],
    ['a regex with / in a class', 'const r = /[/"]/;\nexport const a = 1;'],
    ['a regex after =>', 'const f = () => /"/;\nexport const a = 1;'],
    ['a line continuation (LF) in a string', 'const s = "a\\\nb";\nexport const a = 1;'],
    ['a line continuation (CRLF) in a string', 'const s = "a\\\r\nb";\r\nexport const a = 1;'],
    ['a line continuation in a template', 'const s = `a\\\r\nb`;\r\nexport const a = 1;'],
    ['an escaped quote', "const s = 'it\\'s';\nexport const a = 1;"],
    ['an escaped backtick and ${ in a template', 'const s = `\\` \\${ x`;\nexport const a = 1;'],
    // Fix review 4.
    ['division after a TypeScript non-null `!`', 'const y = sizes[0]! / 2; const s = "/"; export const a = 1;'],
    ['division after a property named like a keyword', 'const y = a.of / 2; const s = "/"; export const a = 1;'],
    [
      'a regex after for await (...)',
      'async function f() { for await (const x of y) /"/.test(x); } export const a = 1;',
    ],
  ])('%s', (_, source) => {
    expect(detectSyntax(source).hasESM).toBe(true);
    expect(declaredExportNames(source).length).toBe(1);
  });
  /* biome-ignore-end lint/suspicious/noTemplateCurlyInString: JS source text under test. */

  test('a non-null `!` before a division in a template expression (fix review 4)', () => {
    const source = [
      "import { style } from '@vanilla-extract/css';",
      'const sizes = [1, 2];',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
      'export const box = style({ aspectRatio: `${sizes[0]! / 2} / ${sizes[1]}` });',
      'export const other = style({});',
      'const local = style({});',
      'export { local as named, local as default };',
    ].join('\n');
    expect(detectSyntax(source)).toEqual({ hasESM: true, isMixed: false });
    expect(declaredExportNames(source)).toEqual(['box', 'other']);
    expect(exportLocalNames(source)).toEqual({ named: 'local', default: 'local' });
    expect(hasDefaultExport(source)).toBe(true);
    // `!=` and `!==` stay operators.
    expect(declaredExportNames('const t = a !== /"/.source; const u = b != /"/;\nexport const x = 1;')).toEqual(['x']);
  });

  test('minified: `}export` and `)export` are ESM', () => {
    expect(detectSyntax('const a=1;function f(){}export const b=2;').hasESM).toBe(true);
    expect(detectSyntax('f(1)\nexport{a}').hasESM).toBe(true);
    expect(declaredExportNames('function f(){}export const b=2;')).toEqual(['b']);
  });

  test('linear: 20k lines in well under a second', () => {
    const source = Array.from(
      { length: 20_000 },
      (_, i) => `export const s${i} = style({ a: [${i}, "x"], b: \`\${i}\` }),\n  t${i} = 1;`,
    ).join('\n');
    const t = performance.now();
    expect(declaredExportNames(source)).toHaveLength(40_000);
    expect(performance.now() - t).toBeLessThan(1000);
  });

  test('code inside template expressions is code: require() there makes an ES module mixed', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(detectSyntax('export const a = `${ require("x") }`;')).toEqual({ hasESM: true, isMixed: true });
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(detectSyntax('exports.a = `${"export default"}`;')).toEqual({ hasESM: false, isMixed: false });
  });
});

describe('stripCommentsAndStrings', () => {
  test('keeps delimiters and line breaks, blanks contents', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(stripCommentsAndStrings('a = "x"; // c\nb = `t${1}`; /* m\n */ c = /r/g;')).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
      'a = ""; \nb = `${1}`;     \n    c = / /g;',
    );
  });

  test('template expressions are code: their strings and comments are blanked, nesting kept', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(stripCommentsAndStrings('`a${ "}" /* ` */ + `b${c}d` }e`; f')).toBe('`${ ""         + `${c}` }`; f');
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

  test('several declarators in one declaration (PR review 2.4)', () => {
    expect(declaredExportNames('export const a = style({}), b = style({});')).toEqual(['a', 'b']);
    expect(
      declaredExportNames('export const a = style({ x: [1, 2], y: f(3, 4) }),\n  { c, d } = obj, [e] = arr, g;'),
    ).toEqual(['a', 'c', 'd', 'e', 'g']);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JS source text under test.
    expect(declaredExportNames('export let a = cond ? 1 : 2, b = `${x, y}`;')).toEqual(['a', 'b']);
  });

  test('a declaration ends at a semicolon, or at a line break that ends the statement', () => {
    expect(declaredExportNames('export const a = style({})\nexport const b = 1')).toEqual(['a', 'b']);
    expect(declaredExportNames('export const a = 1\nconst b = 2, c = 3')).toEqual(['a']);
    expect(declaredExportNames('export const a = x\n  .y, b = 1;')).toEqual(['a', 'b']);
    expect(declaredExportNames('export const a = 1,\n  b = 2;')).toEqual(['a', 'b']);
  });

  test('type arguments of a call are not declarators (fix review 4)', () => {
    expect(declaredExportNames('export const B = forwardRef<A, Props>((p, r) => null), C = 1;')).toEqual(['B', 'C']);
    expect(declaredExportNames('export const m = new Map<string, Array<number>>(), n = 2;')).toEqual(['m', 'n']);
    // Comparisons are not type arguments.
    expect(declaredExportNames('export const lt = a < b, gt = c > d;')).toEqual(['lt', 'gt']);
  });

  test('comments and strings do not count; async functions do', () => {
    const source = [
      '// export const commented = 1;',
      "const s = 'export const inString = 1';",
      'export async function load() {}',
      'export const real = 1;',
    ].join('\n');
    expect(declaredExportNames(source)).toEqual(['load', 'real']);
  });
});

describe('hasDefaultExport', () => {
  test.each([
    ['export default x;', true],
    ['const a = 1;\nexport { a as default };', true],
    ['export { b, a as default };', true],
    ["export { default } from './a.css';", true],
    ["export { x as default } from './a.css';", true],
    ["export * as default from './a.css';", true],
    ["export { default as foo } from './a.css';", false],
    ['// export default x\nexport const a = 1;', false],
    ["const s = 'export default x';\nexport const a = 1;", false],
    ['/* export { a as default } */ export const a = 1;', false],
    ['const defaultValue = 1; export { defaultValue };', false],
  ])('%s', (source, expected) => {
    expect(hasDefaultExport(source)).toBe(expected);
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

// Compiled output of another integration, left to the JS / CSS pipeline, and source files
// that only look like it (fix review 2, 7).
describe('isCompiledStyleModule', () => {
  test.each([
    ['rollup-plugin, `[name][extname]`', "import './button.css.js.vanilla.css';\nvar a = 'x';\nexport { a };", true],
    [
      'rollup-plugin, Rollup’s default `assets/[name]-[hash][extname]`',
      "import './assets/plain.css.js.vanilla-CSk0hLXL.css';\nvar a = 'x';\nexport { a };",
      true,
    ],
    ['`[name].[hash][extname]`', "import '../assets/plain.css.js.vanilla.CSk0hL_X.css';\nexport var a = 'x';", true],
    [
      'a recipe runtime',
      "import { createRuntimeFn as _7a468 } from '@vanilla-extract/recipes/createRuntimeFn';\nexport var b = _7a468({});",
      true,
    ],
    ['a source file', "import { style } from '@vanilla-extract/css';\nexport const a = style({});", false],
    [
      'pre-compiled with a file scope',
      "import { setFileScope } from '@vanilla-extract/css/fileScope';\nimport './a.vanilla.css';",
      false,
    ],
    [
      'recipe() with sprinkles utils, no @vanilla-extract/css import',
      "import { recipe } from '@vanilla-extract/recipes';\nimport { createMapValueFn } from '@vanilla-extract/sprinkles/createUtils';\nexport const b = recipe({});",
      false,
    ],
    [
      'sprinkles source',
      "import { defineProperties, createSprinkles } from '@vanilla-extract/sprinkles';\nexport const s = createSprinkles(defineProperties({}));",
      false,
    ],
    [
      'a style API call through a helper, with a runtime import',
      "import { style } from '../lib/ve';\nimport { createUtils } from '@vanilla-extract/sprinkles/createUtils';\nexport const a = style({});",
      false,
    ],
    ['a plain module', "export const a = 'x';", false],
  ])('%s', (_, source, expected) => {
    expect(isCompiledStyleModule(source)).toBe(expected);
  });
});

// Review of PR #2, 2.2: what decides how a style file is handled is read with the lexer,
// never on the raw source, and the lexer keeps its place in JSX and after a few more tokens.
describe('module specifiers, as the lexer reads them (review of PR #2)', () => {
  test.each([
    ['import x from "a";', ['a']],
    ["import 'a'; import * as b from 'b'; export * from './c'; export { d } from './d';", ['a', 'b', './c', './d']],
    ['const a = require("a"); const b = await import("b");', ['a', 'b']],
    ['import{a}from"b"', ['b']],
    ['// import "./a.vanilla.css"\nexport const a = 1;', []],
    ['/* import "./a.vanilla.css" */ export const a = 1;', []],
    ['const s = "import \'./a.vanilla.css\'";', []],
    ['const s = `from "./a.vanilla.css"`;', []],
    ['obj.require("a"); x.import("b");', []],
  ])('%s', (source, expected) => {
    expect(moduleSpecifiers(source)).toEqual(expected);
  });
});

describe('addFileScope: a file scope is pre-compiled only when the module imports it (review of PR #2)', () => {
  test.each([
    [
      'a line comment',
      "// See @vanilla-extract/css/fileScope\nimport { style } from '@vanilla-extract/css';\nexport const a = style({});",
    ],
    [
      'a block comment',
      "/* @vanilla-extract/css/fileScope */\nimport { style } from '@vanilla-extract/css';\nexport const a = style({});",
    ],
    [
      'a string',
      "import { style } from '@vanilla-extract/css';\nexport const a = style({}); export const s = '@vanilla-extract/css/fileScope';",
    ],
  ])('mentioned in %s: the file scope is still added', (_, source) => {
    expect(addFileScope({ ...base, source })).toBe(`${ESM_HEAD}\n${source}\n__ve_endFileScope();\n`);
  });

  test('a comment that mentions setFileScope( before the real call: the call is re-pointed', () => {
    const source = [
      'import { setFileScope, endFileScope } from "@vanilla-extract/css/fileScope";',
      '// setFileScope("not-this-one")',
      'setFileScope("lib.css.ts", "lib");',
      'endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source });
    expect(out).toContain('// setFileScope("not-this-one")');
    expect(out).toContain('setFileScope("app/app.css.ts", "my-package");');
  });

  test('CJS: require of the file scope module is pre-compiled output too', () => {
    const source = [
      'const fs = require("@vanilla-extract/css/fileScope");',
      'fs.setFileScope("lib.css.js", "lib");',
      'exports.a = 1;',
      'fs.endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source, cjsFooter: 'CJS_FOOTER' });
    expect(out).toBe(`${source.replace('"lib.css.js", "lib"', '"app/app.css.ts", "my-package"')}\nCJS_FOOTER`);
  });

  test('the re-pointed file scope of pre-compiled output is counted, so a throw still ends it', () => {
    const source = [
      'import { setFileScope, endFileScope } from "@vanilla-extract/css/fileScope";',
      'setFileScope("lib.css.ts", "lib");',
      'export const a = 1;',
      'endFileScope();',
    ].join('\n');
    const out = addFileScope({ ...base, source, counter: 'S', footer: 'FOOTER' });
    expect(out).toBe(
      [
        'import { setFileScope, endFileScope } from "@vanilla-extract/css/fileScope";',
        'setFileScope("app/app.css.ts", "my-package"), S.pushedFileScopes = (S.pushedFileScopes || 0) + 1;',
        'export const a = 1;',
        'endFileScope();',
        'S.pushedFileScopes -= 1;',
        'FOOTER',
      ].join('\n'),
    );
  });
});

describe('isCompiledStyleModule: specifiers from the lexer, createUtils (review of PR #2)', () => {
  test.each([
    [
      'a CSS import in a comment',
      "// import './a.vanilla.css'\nimport { makeBox } from './helpers';\nexport const box = makeBox();",
      false,
    ],
    [
      'a CSS import in a string',
      'export const note = "import \'./a.vanilla.css\'";\nexport const box = make();',
      false,
    ],
    [
      'sprinkles createUtils and a local helper: a source file',
      "import { createMapValueFn } from '@vanilla-extract/sprinkles/createUtils';\nimport { properties } from './properties.css';\nexport const mapValue = createMapValueFn(properties);",
      false,
    ],
    [
      'compiled output with createUtils and its CSS file',
      "import './assets/x.css.js.vanilla-Ab12.css';\nimport { createMapValueFn as _a } from '@vanilla-extract/sprinkles/createUtils';\nexport var mapValue = _a({ conditions: {} });",
      true,
    ],
    ['`_`-joined hash', "import './assets/plain.css.js.vanilla_CSk0hLXL.css';\nexport var a = 'x';", true],
  ])('%s', (_, source, expected) => {
    expect(isCompiledStyleModule(source)).toBe(expected);
  });
});

describe('compiledCssImports (review of PR #2)', () => {
  test('a module known to be compiled: every relative CSS import, whatever its name', () => {
    const source = [
      "import './assets/8f9a1b.css';",
      "import '../shared.vanilla.css';",
      "import 'kit/reset.css';",
      "// import './commented.css'",
      "import { createRuntimeFn as _a } from '@vanilla-extract/recipes/createRuntimeFn';",
      'export var b = _a({});',
    ].join('\n');
    expect(compiledCssImports(source)).toEqual(['./assets/8f9a1b.css', '../shared.vanilla.css']);
  });
});

describe('lexing: JSX and a few more tokens (review of PR #2)', () => {
  test.each([
    ['a JSX closing tag', 'const el = <div>hi</div>; export const box = style({ width: 10 / 2 });'],
    ['nested JSX closing tags', 'const el = <a><b>x</b></a>;\nexport const box = style({ width: 10 / 2 });'],
    ['a regex after export default', 'export default /"/; export const a = 1;'],
    ['division after a method named if', 'const y = obj.if(x) / 2; const s = "/"; export const a = 1;'],
    ['division after a method named while', 'const y = obj.while(x) / 2; const s = "/"; export const a = 1;'],
  ])('%s', (_, source) => {
    expect(detectSyntax(source).hasESM).toBe(true);
    expect(declaredExportNames(source)).toHaveLength(1);
  });

  test('the JSX closing tag no longer starts a regex', () => {
    expect(stripCommentsAndStrings('const el = <div>hi</div>; export const box = style({ width: 10 / 2 });')).toBe(
      'const el = <div>hi</div>; export const box = style({ width: 10 / 2 });',
    );
  });
});

// Review of the second fix round: blanked comments are runs of spaces, which the specifier
// pattern must cross in linear time.
describe('moduleSpecifiers: linear', () => {
  test.each([
    ['a long comment after import', `import /* ${'x'.repeat(40_000)} */ { a } from './a';\n`, ['./a']],
    ['a long run of spaces after import', `import${' '.repeat(40_000)}x;\nimport './b';\n`, ['./b']],
    ['a long comment after require(', `require( /* ${'x'.repeat(40_000)} */ './c');\n`, ['./c']],
  ])('%s', (_, source, expected) => {
    const t = performance.now();
    expect(moduleSpecifiers(source)).toEqual(expected);
    expect(performance.now() - t).toBeLessThan(100);
  });
});

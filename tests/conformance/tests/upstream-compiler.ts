// What upstream's compiler tests expect, read from upstream/tests/compiler/compiler.test.ts
// (vanilla-extract 995d1e8) by line number: the inline snapshots are parsed from that
// copy, not retyped here. The Vite compiler there runs with `root: __dirname`
// (tests/compiler, package `@vanilla-extract-private/tests`), the layout the conformance
// builds use for these fixtures, so the hashes are the same.
import fs from 'node:fs';
import path from 'node:path';

import { type Mode, UPSTREAM_DIR } from './helpers/project';

const SOURCE = path.join(UPSTREAM_DIR, 'tests/compiler/compiler.test.ts');
const LINES = fs.readFileSync(SOURCE, 'utf8').split('\n');

/** The template of the `toMatchInlineSnapshot(` call on `line` (1-based), dedented. */
export function inlineSnapshot(line: number): string {
  const first = LINES[line - 1] ?? '';
  if (!first.includes('toMatchInlineSnapshot(`')) throw new Error(`compiler.test.ts:${line} is not an inline snapshot`);
  const body: string[] = [];
  for (let i = line; i < LINES.length; i++) {
    const l = LINES[i] as string;
    if (/^\s*`\);$/.test(l)) break;
    body.push(l);
  }
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => (/^\s*/.exec(l) as RegExpExecArray)[0].length));
  return body.map((l) => l.slice(indent)).join('\n');
}

export interface ModuleSnapshot {
  fixture: string;
  mode: Mode;
  /** The style file `processVanillaFile` was given. */
  file: string;
  /** Line of `expect(output.source).toMatchInlineSnapshot(`. */
  line: number;
}

/**
 * `processVanillaFile(file).source`: the CSS imports (one per file scope with CSS, in
 * order) and the exported values (`export var x = '...'`; values that are not plain
 * strings, such as a recipe call, are left to `RECIPE_EXPORTS`).
 */
export const MODULE_SNAPSHOTS: ModuleSnapshot[] = [
  {
    fixture: 'compiler/class-composition',
    mode: 'development',
    file: 'fixtures/class-composition/styles.css.ts',
    line: 113,
  },
  {
    fixture: 'compiler/class-composition',
    mode: 'production',
    file: 'fixtures/class-composition/styles.css.ts',
    line: 270,
  },
  {
    fixture: 'compiler/class-composition',
    mode: 'development',
    file: 'fixtures/class-composition/base.css.ts',
    line: 306,
  },
  {
    fixture: 'compiler/class-composition',
    mode: 'development',
    file: 'fixtures/class-composition/button.css.ts',
    line: 313,
  },
  {
    fixture: 'compiler/class-composition',
    mode: 'development',
    file: 'fixtures/class-composition/stepper.css.ts',
    line: 320,
  },
  {
    fixture: 'compiler/unused-compositions',
    mode: 'development',
    file: 'fixtures/unused-compositions/styles_a.css.ts',
    line: 383,
  },
  {
    fixture: 'compiler/unused-compositions',
    mode: 'development',
    file: 'fixtures/unused-compositions/styles_b.css.ts',
    line: 393,
  },
  { fixture: 'compiler/selectors', mode: 'development', file: 'fixtures/selectors/getter.css.ts', line: 414 },
  { fixture: 'compiler/recipes', mode: 'development', file: 'fixtures/recipes/recipeClassNames.css.ts', line: 446 },
  { fixture: 'compiler/vite-config', mode: 'development', file: 'fixtures/vite-config/alias.css.ts', line: 484 },
  {
    fixture: 'compiler/tsconfig-paths',
    mode: 'development',
    file: 'fixtures/tsconfig-paths/src/main.css.ts',
    line: 526,
  },
  { fixture: 'compiler/vite-config', mode: 'development', file: 'fixtures/vite-config/image.css.ts', line: 547 },
  {
    fixture: 'compiler/assets-inline-limit+no-inline',
    mode: 'development',
    file: 'fixtures/assets-inline-limit/styles.css.ts',
    line: 600,
  },
  {
    fixture: 'compiler/assets-inline-limit',
    mode: 'development',
    file: 'fixtures/assets-inline-limit/styles.css.ts',
    line: 625,
  },
];

export function parseModuleSnapshot(line: number): { imports: string[]; exports: Record<string, string> } {
  const text = inlineSnapshot(line);
  const imports = [...text.matchAll(/^import '\{\{__dirname\}\}\/(.+)\.vanilla\.css';$/gm)].map((m) => m[1] as string);
  const exports = Object.fromEntries(
    [...text.matchAll(/^export var (\w+) = '([^']*)';$/gm)].map((m) => [m[1] as string, m[2] as string]),
  );
  return { imports, exports };
}

/** A recipe's class names, from the `createRuntimeFn({...})` call of compiler.test.ts:449. */
export const RECIPE_EXPORTS = [
  {
    fixture: 'compiler/recipes',
    file: 'fixtures/recipes/recipeClassNames.css.ts',
    path: ['recipeWithReferences', '$function', 'props', 'classNames', 'base'],
    value: 'recipeClassNames_recipeWithReferences__129pj258',
    line: 449,
  },
  {
    fixture: 'compiler/recipes',
    file: 'fixtures/recipes/recipeClassNames.css.ts',
    path: ['recipeWithReferences', '$function', 'props', 'classNames', 'variants', 'first', 'true'],
    value: 'recipeClassNames_recipeWithReferences_first_true__129pj259',
    line: 449,
  },
] as const;

export interface CssSnapshot {
  fixture: string;
  mode: Mode;
  /** Line of the `toMatchInlineSnapshot(` holding `getCssForFile(file).css` (or `getAllCss()`). */
  line: number;
  what: string;
  /** The URL inside `url()` is the bundler's: compared as `url(<asset>)`, and why. */
  urls?: string;
}

const VITE_URLS = "the asset URL is Vite's (`base`, `assetsInlineLimit` encoding); Rsbuild's here";

/**
 * `getCssForFile(file).css` and `getAllCss()`. The copies of the first two in the
 * "root relative paths" tests (lines 175, 187, 221, 233) are the same text and not listed.
 * Line 509 (`plugin.css.ts`, a Vite plugin's virtual module) is left out with the file.
 */
export const CSS_SNAPSHOTS: CssSnapshot[] = [
  { fixture: 'compiler/class-composition', mode: 'development', line: 129, what: 'styles.css.ts' },
  { fixture: 'compiler/class-composition', mode: 'development', line: 141, what: 'shared.css.ts' },
  { fixture: 'compiler/class-composition', mode: 'production', line: 276, what: 'styles.css.ts (short identifiers)' },
  { fixture: 'compiler/class-composition', mode: 'development', line: 330, what: 'base.css.ts' },
  { fixture: 'compiler/class-composition', mode: 'development', line: 345, what: 'button.css.ts' },
  { fixture: 'compiler/class-composition', mode: 'development', line: 357, what: 'stepper.css.ts' },
  { fixture: 'compiler/unused-compositions', mode: 'development', line: 399, what: 'shared.css.ts' },
  { fixture: 'compiler/selectors', mode: 'development', line: 420, what: 'getter.css.ts' },
  { fixture: 'compiler/recipes', mode: 'development', line: 452, what: 'recipeClassNames.css.ts' },
  { fixture: 'compiler/vite-config', mode: 'development', line: 489, what: 'alias.css.ts' },
  { fixture: 'compiler/tsconfig-paths', mode: 'development', line: 531, what: 'main.css.ts' },
  { fixture: 'compiler/vite-config', mode: 'development', line: 553, what: 'image.css.ts', urls: VITE_URLS },
  { fixture: 'compiler/class-composition', mode: 'development', line: 571, what: 'getAllCss() after button + stepper' },
  {
    fixture: 'compiler/assets-inline-limit+no-inline',
    mode: 'development',
    line: 605,
    what: 'styles.css.ts (assetsInlineLimit 0)',
    urls: VITE_URLS,
  },
  {
    fixture: 'compiler/assets-inline-limit',
    mode: 'development',
    line: 630,
    what: 'styles.css.ts (inlined)',
    urls: VITE_URLS,
  },
  { fixture: 'compiler/no-css-output', mode: 'development', line: 852, what: 'a.css.ts' },
];

export type Assertion =
  | { kind: 'imports'; file: string; imports: string[] }
  | { kind: 'no-css'; file: string }
  | { kind: 'css-contains'; text: string };

/** The `expect(...)` calls of the last two tests, as checks on this plugin's output. */
export const ASSERTIONS: Array<{ fixture: string; mode: Mode; line: number; check: Assertion }> = [
  // 846-849: the module imports its own CSS and not the CSS-less dependency's.
  {
    fixture: 'compiler/no-css-output',
    mode: 'development',
    line: 846,
    check: { kind: 'imports', file: 'fixtures/no-css-output/a.css.ts', imports: ['fixtures/no-css-output/a.css.ts'] },
  },
  // 877-882: a module that only composes existing classes imports their CSS only.
  {
    fixture: 'compiler/empty-recipe-css',
    mode: 'development',
    line: 877,
    check: {
      kind: 'imports',
      file: 'fixtures/empty-recipe-css/recipe.css.ts',
      imports: ['fixtures/empty-recipe-css/sprinkles.css.ts'],
    },
  },
  // 885: and has no CSS of its own.
  {
    fixture: 'compiler/empty-recipe-css',
    mode: 'development',
    line: 885,
    check: { kind: 'no-css', file: 'fixtures/empty-recipe-css/recipe.css.ts' },
  },
  // 888-889.
  {
    fixture: 'compiler/empty-recipe-css',
    mode: 'development',
    line: 888,
    check: { kind: 'css-contains', text: '.sprinkles_padding_0' },
  },
  {
    fixture: 'compiler/empty-recipe-css',
    mode: 'development',
    line: 889,
    check: { kind: 'css-contains', text: 'padding: 16px' },
  },
];

// What the conformance suite expects beyond "the same as the official plugin". Every
// entry is a difference the suite asserts, so that a change (a fix upstream, a change
// in this plugin) shows up as a failing test.
import type { DeviationKind } from './helpers/compare';

/**
 * Fixtures @vanilla-extract/webpack-plugin cannot build on Rsbuild 2.3.5 / Rspack 2.3.4,
 * with the error it fails with. Nothing to compare against there; ours is checked
 * against upstream's snapshots instead.
 */
export const OFFICIAL_FAILS: Record<string, { error: RegExp; why: string }> = {
  'template-string-paths': {
    error: /Didn't get a result from child compiler[\s\S]*src\/\[id\]\/index\.css\.ts/,
    why:
      "`src/[id]/index.css.ts` and `src/[[id]]/index.css.ts` fail with `Didn't get a result from child compiler`. " +
      "The plugin names its child compiler's output after the file path with `[id]` escaped as `[\\id\\]`, " +
      "webpack's syntax for a literal `[id]`. Rspack 2.3.4 keeps the backslashes in the asset name " +
      "(`output.filename: 'src/[\\id\\]/index.css.ts'` emits `src/[\\id\\]/index.css.ts`), so the asset the " +
      'plugin then looks up under the file path is not there.',
  },
  'compiler/assets-inline-limit+no-inline-no-guide': {
    error: /Can't resolve '\/static\/svg\/square\.\w+\.svg'/,
    why:
      "With `output.dataUriLimit: 0` and without the guide's `tools.cssLoader.url: false`, the CSS of " +
      '`styles.css.ts` holds the URL the child compilation emitted (`/static/svg/square.<hash>.svg`), and ' +
      "css-loader then fails to resolve it as a module (`Can't resolve '/static/svg/square.<hash>.svg'`). " +
      "With the guide's setting it builds (`compiler/assets-inline-limit+no-inline`). This plugin needs no " +
      'setting: its CSS holds a relative URL to the source file, which css-loader resolves and emits.',
  },
};

/**
 * Deliberate differences from the official plugin other than debug names, each
 * asserted: `oursOnlyCss` are the top-level CSS nodes only ours emits (removed before
 * comparing, and required to be there); `js`: how the production JS differs;
 * `screenshot`: the page looks different (asserted to differ).
 */
export interface Exception {
  why: string;
  oursOnlyCss?: RegExp;
  /** Every production JS difference the suite reports matches one of these, and each matches one. */
  js?: RegExp[];
  screenshot?: boolean;
}

export const EXCEPTIONS: Record<string, Exception> = {
  'supplemental/packages': {
    why:
      '`side-effect-free-lib` declares `"sideEffects": false`, and its `global.css.js` holds only a ' +
      '`globalStyle`. This plugin marks style files as side effects, so the import survives and its CSS is ' +
      'emitted. @vanilla-extract/webpack-plugin marks only its virtual CSS modules, so Rspack drops ' +
      '`global.css.js` and the global style is lost (the body outline is missing). The production JS ' +
      'differs only in `index.html` (the stylesheet name carries the CSS hash).',
    oursOnlyCss: /^body \{\s*outline/,
    js: [/^index\.html differs$/],
    screenshot: true,
  },
  'supplemental/assets': {
    why:
      'An exported asset URL: this plugin exports an import of the asset, so Rspack emits the asset module ' +
      'and the URL follows the runtime public path; the official plugin exports the string its child ' +
      'compilation produced (`"/static/svg/logo.<hash>.svg"`). The values are equal here and the file exists; ' +
      'the production JS differs (322 B vs 151 B).',
    js: [
      /^index\.html differs$/,
      /^static\/js\/index\.\w+\.js: official 151 B, ours missing B$/,
      /^static\/js\/index\.\w+\.js: official missing B, ours 322 B$/,
    ],
  },
};

/**
 * Development debug names that differ from the official plugin, per fixture:
 * identifier key (`<file scope hash><ref count>`) -> [official prefix, our prefix, rule, note].
 * Production names are identical everywhere (asserted).
 */
export const DEV_DEVIATIONS: Record<string, Record<string, [string, string, DeviationKind, string]>> = {
  features: {
    '87f2ru6': [
      'features_styleCompositionInSelector',
      'features',
      'not-exported',
      '`style({ color })` nested in `style([...])`',
    ],
    '87f2ru7': [
      'features_styleCompositionInSelector',
      'features',
      'not-exported',
      '`style({ backgroundColor })` nested in `style([...])`',
    ],
    '87f2ru9': [
      'features_styleVariantsCompositionInSelector_variant',
      'features',
      'not-exported',
      '`style()` nested in a `styleVariants` value',
    ],
    '87f2rua': [
      'features_styleVariantsCompositionInSelector_variant',
      'features',
      'not-exported',
      '`style()` nested in a `styleVariants` value',
    ],
  },
  layers: {
    '18onbx40': ['styles_base', 'styles', 'not-exported', 'local `const base = layer({ parent: lib })`'],
    '18onbx42': ['styles_utilities', 'styles', 'not-exported', 'local `const utilities = layer({ parent: lib })`'],
  },
  'low-level': {
    cj5d030: ['color', '', 'not-exported', 'local `const color = createVar()`'],
  },
  recipes: {
    spi1fr2: [
      'styles_calm',
      'styles',
      'not-exported',
      'local `const calm = createTheme(...)`, used as a recipe variant (`tone: { calm }`)',
    ],
    spi1fr3: ['styles_angry', 'styles', 'not-exported', 'local `const angry = createTheme(...)`'],
    spi1fre: [
      'styles',
      'styles_parentRecipe',
      'named-by-export',
      '`export const parentRecipe = recipe({ variants })`: no `base`',
    ],
  },
  sprinkles: {
    '3nw5tz0': ['alpha', '', 'not-exported', 'local `createVar()`'],
    '3nw5tz1': ['textAlpha', '', 'not-exported', 'local `createVar()`'],
    '3nw5tz2': ['color', '', 'not-exported', 'local `createVar()`'],
    '3nw5tz3': ['styles_containerName', 'styles', 'not-exported', 'local `createContainer()`'],
    '3nw5tz1u': [
      'styles',
      'styles_preComposedSprinklesUsedInSelector',
      'named-by-export',
      '`export const preComposedSprinklesUsedInSelector = sprinkles({...})`',
    ],
  },
  themed: {
    blj6yb0: ['styles_impact', 'styles', 'not-exported', 'local `const impact = fontFace(...)`'],
    blj6yb2: ['styles_iDunno', 'styles', 'not-exported', 'local `const iDunno = style(...)`'],
    blj6yb4: ['blankVar1', '', 'not-exported', 'local `createVar({ syntax, ... })`'],
    blj6yb5: ['blankVar2', '', 'not-exported', 'local `createVar()`'],
    blj6yb6: ['styles_opacity_1/2', 'styles_opacity_1_2', 'escaped-key', "`styleVariants({ '1/2': ... })`"],
    blj6yb7: ['styles_opacity_1/4', 'styles_opacity_1_4', 'escaped-key', "`styleVariants({ '1/4': ... })`"],
    cdwe0v7: ['themes_themeLayer', 'themes', 'not-exported', 'local `const themeLayer = layer()`'],
  },
  thirdparty: {
    '19mmd6u0': ['color', '', 'not-exported', 'local `createVar()`'],
  },
  'unused-modules': {
    '13dn9qt0': ['reset_default', 'reset', 'not-exported', '`export default style(...)`'],
    '1mtonhh0': ['shared_default', 'shared', 'not-exported', '`export default style(...)`'],
    ej6spg0: ['unused_className', 'unused', 'not-exported', 'local `const className = style(...)`'],
    plqi3i0: ['used_className', 'used', 'not-exported', 'local `const className = style(...)`'],
  },
  'supplemental/api': {
    '1f3vw6p7': ['recipes_list', 'recipes_list_0', 'array-index', '`export const list = [style(...), style(...)]`'],
    '1f3vw6p8': ['recipes_list', 'recipes_list_1', 'array-index', '`export const list = [style(...), style(...)]`'],
  },
  'supplemental/cjs': {
    '1wi4a0v1': [
      'styles',
      'styles_box',
      'named-by-export',
      "CommonJS `exports.box = style(...)`: Babel's debug ids name declarations only",
    ],
    '1wi4a0v2': [
      'styles',
      'styles_label',
      'named-by-export',
      "CommonJS `exports.label = style(...)`: Babel's debug ids name declarations only",
    ],
  },
  'compiler/empty-recipe-css': {
    '1vum5mn1': ['recipe', 'recipe_root', 'named-by-export', '`export const root = recipe({ variants })`: no `base`'],
  },
  'compiler/recipes': {
    '129pj252': [
      'recipeClassNames_basic_spaceWithDefault_large',
      'recipeClassNames_spaceWithDefault_large',
      'not-exported',
      'variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe)',
    ],
    '129pj253': [
      'recipeClassNames_basic_spaceWithoutDefault_small',
      'recipeClassNames_spaceWithoutDefault_small',
      'not-exported',
      'variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe)',
    ],
    '129pj255': [
      'recipeClassNames_basic_color_red',
      'recipeClassNames_color_red',
      'not-exported',
      'variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe)',
    ],
    '129pj257': [
      'recipeClassNames_basic_rounded_true',
      'recipeClassNames_rounded_true',
      'not-exported',
      'variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe)',
    ],
  },
};

/**
 * Differences from upstream's own expectations (the compiler tests run the Vite
 * compiler) that the official plugin on Rsbuild shares, so they are not this plugin's:
 * check label -> why and the exact details the suite reports.
 */
const UNUSED_COMPOSITIONS =
  'The Vite compiler keeps the class of a composition no selector uses (`style([shared])`); ' +
  "@vanilla-extract/integration's `processVanillaFile`, which the webpack plugin uses, strips it from the " +
  'exported string, and so does this plugin. The official plugin on Rsbuild exports the same value as ours.';

export const UPSTREAM_DIFFERENCES: Record<string, Record<string, { why: string; details: string[] }>> = {
  'compiler/unused-compositions': {
    'compiler.test.ts:383 exports of fixtures/unused-compositions/styles_a.css.ts': {
      why: UNUSED_COMPOSITIONS,
      details: ['root: expected styles_a_root__mh4uy80 shared_shared__5i7sy00, got shared_shared__5i7sy00'],
    },
    'compiler.test.ts:393 exports of fixtures/unused-compositions/styles_b.css.ts': {
      why: UNUSED_COMPOSITIONS,
      details: ['root: expected styles_b_root__1k6843p0 shared_shared__5i7sy00, got shared_shared__5i7sy00'],
    },
  },
  'compiler/empty-recipe-css': {
    'compiler.test.ts:877 imports': {
      why:
        'The Vite compiler leaves out the CSS import of a file scope whose CSS is empty (`recipe()` registers ' +
        "`style({})` for its base class). @vanilla-extract/integration's `processVanillaFile` imports every " +
        'file scope that registered CSS objects, empty or not, and so does this plugin; the official plugin on ' +
        'Rsbuild imports the same modules (the empty one adds no CSS).',
      details: [
        'fixtures/empty-recipe-css/recipe.css.ts: fixtures/empty-recipe-css/sprinkles.css.ts, fixtures/empty-recipe-css/recipe.css.ts',
      ],
    },
  },
};

/** Computed `color` of each element `template-string-paths` renders (no official build to compare with). */
export const TEMPLATE_STRING_PATHS_COLORS = [
  'rgb(0, 0, 255)', // blue
  'rgb(255, 99, 71)', // tomato
  'rgb(189, 183, 107)', // darkkhaki
  'rgb(0, 255, 0)', // lime
  'rgb(218, 112, 214)', // orchid
  'rgb(75, 0, 130)', // indigo
];

/** The `@vanilla-extract/css` release that supports `@scope`. */
export const SCOPE_SINCE = '1.21.0';

/**
 * Rules each build repeats, per mode, with `@vanilla-extract/css` before SCOPE_SINCE (the
 * runs of scripts/conformance-versions.mjs): it emits the sprinkles fixture's `@scope`
 * condition as a malformed rule twice. From SCOPE_SINCE on, no rule may repeat.
 */
export const NO_SCOPE_DUPLICATES: Record<string, number> = { sprinkles: 1 };

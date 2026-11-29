// Parity with the official Babel debug ids, case by case.
//
// Source: vanilla-extract `packages/babel-plugin-debug-ids/src/index.test.ts`.
// Each upstream case shows which debugId Babel injects. Here the same style
// definitions run twice under the same file scope:
//   - "ours":     as written (no debug ids), then the plugin's export-based rename;
//   - "official": with the debug id Babel would have injected, no rename.
// Identifiers and CSS must then be equal byte for byte (the ref counter runs in
// the same order, so even the hashes match).
//
// Cases where the export-based rename cannot (or does not) match are at the
// bottom, asserting today's behaviour so a change is deliberate.
import { describe, expect, test } from '@rstest/core';
import {
  createContainer,
  createGlobalTheme,
  createGlobalThemeContract,
  createTheme,
  createThemeContract,
  createVar,
  createViewTransition,
  fontFace,
  globalFontFace,
  globalKeyframes,
  globalLayer,
  globalStyle,
  keyframes,
  layer,
  style,
  styleVariants,
} from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { evaluate } from './helpers/evaluate';

// Upstream transforms './dir/mockFilename.css.ts'.
const FILE = 'dir/mockFilename.css.ts';
const PKG = 'my-package';
const ID = '[0-9a-z]+';
const re = (pattern: string) => new RegExp(pattern);

type Ns = Record<string, any>;

/** Flatten every string reachable from the exports (recipes: their class name config). */
function strings(value: unknown, path = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === 'string') out[path] = value;
  else if (typeof value === 'function') {
    const fn = value as { __function_serializer__?: { args: unknown[] }; __recipe__?: { args: unknown[] } };
    strings((fn.__function_serializer__ ?? fn.__recipe__)?.args, `${path}()`, out);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) strings(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

function run(source: string, define: () => Ns, rename: boolean, file = FILE) {
  const e = evaluate([{ filePath: file, source, define }], PKG, { rename });
  const ns = e.ns[file] ?? {};
  const renamed = Object.fromEntries(Object.entries(strings(ns)).map(([k, v]) => [k, e.rename(v)]));
  return { ns, strings: renamed, css: e.css };
}

/** Our rename of `ours` must produce what VE produces for `official`, byte for byte. */
function expectParity(source: string, ours: () => Ns, official: () => Ns, file = FILE) {
  const a = run(source, ours, true, file);
  const b = run(source, official, false, file);
  expect(a.strings).toEqual(b.strings);
  expect(a.css).toEqual(b.css);
  return a;
}

const identity = <T>(v: T): T => v;

describe('babel-plugin-debug-ids parity (supported)', () => {
  test('style assigned to const', () => {
    const { strings } = expectParity(
      'export const one = style({ zIndex: 2 });',
      () => ({ one: style({ zIndex: 2 }) }),
      () => ({ one: style({ zIndex: 2 }, 'one') }),
    );
    expect(strings.one).toMatch(re(`^mockFilename_one__${ID}$`));
  });

  test('styleVariants assigned to const', () => {
    expectParity(
      'export const colors = styleVariants({ red: { color: "red" } });',
      () => ({ colors: styleVariants({ red: { color: 'red' } }) }),
      () => ({ colors: styleVariants({ red: { color: 'red' } }, 'colors') }),
    );
  });

  test('styleVariants with mapper assigned to const', () => {
    expectParity(
      'export const colors = styleVariants({ red: "red" }, (color) => ({ color }));',
      () => ({ colors: styleVariants({ red: 'red' }, (color) => ({ color })) }),
      () => ({ colors: styleVariants({ red: 'red' }, (color) => ({ color }), 'colors') }),
    );
  });

  test('style assigned to object property (exported object)', () => {
    const { strings } = expectParity(
      'export const test = { one: { two: style({ zIndex: 2 }) } };',
      () => ({ test: { one: { two: style({ zIndex: 2 }) } } }),
      () => ({ test: { one: { two: style({ zIndex: 2 }, 'test_one_two') } } }),
    );
    expect(strings['test.one.two']).toMatch(re(`^mockFilename_test_one_two__${ID}$`));
  });

  test('createVar assigned to const', () => {
    const { strings } = expectParity(
      'export const myVar = createVar();',
      () => ({ myVar: createVar() }),
      () => ({ myVar: createVar('myVar') }),
    );
    expect(strings.myVar).toMatch(re(`^var\\(--myVar__${ID}\\)$`));
  });

  test('typed createVar assigned to const (@property rule renamed too)', () => {
    const { css } = expectParity(
      'export const myVar = createVar({ syntax: "*", inherits: true });',
      () => ({ myVar: createVar({ syntax: '*', inherits: true }) }),
      () => ({ myVar: createVar({ syntax: '*', inherits: true }, 'myVar') }),
    );
    expect(css).toMatch(re(`@property --myVar__${ID}`));
  });

  test('createContainer assigned to const', () => {
    expectParity(
      'export const myContainer = createContainer();',
      () => ({ myContainer: createContainer() }),
      () => ({ myContainer: createContainer('myContainer') }),
    );
  });

  test('createViewTransition assigned to const', () => {
    expectParity(
      'export const myViewTransition = createViewTransition();',
      () => ({ myViewTransition: createViewTransition() }),
      () => ({ myViewTransition: createViewTransition('myViewTransition') }),
    );
  });

  test('fontFace assigned to const', () => {
    expectParity(
      'export const myFont = fontFace({ src: \'local("Comic Sans MS")\' });',
      () => ({ myFont: fontFace({ src: 'local("Comic Sans MS")' }) }),
      () => ({ myFont: fontFace({ src: 'local("Comic Sans MS")' }, 'myFont') }),
    );
  });

  test('keyframes assigned to const', () => {
    const frames = { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } };
    expectParity(
      'export const myAnimation = keyframes(frames);',
      () => ({ myAnimation: keyframes(frames) }),
      () => ({ myAnimation: keyframes(frames, 'myAnimation') }),
    );
  });

  test('layer assigned to const; a provided debugId is kept', () => {
    expectParity(
      'export const autoDebugId = layer();\nexport const providedDebugId = layer("utils");',
      () => ({ autoDebugId: layer(), providedDebugId: layer('utils') }),
      () => ({ autoDebugId: layer('autoDebugId'), providedDebugId: layer('utils') }),
    );
  });

  test('layer assigned to a variable (exported let)', () => {
    expectParity(
      'export let reset;\nreset = layer();',
      () => {
        // biome-ignore lint/style/useConst: mirrors the upstream case (declaration, then assignment).
        let reset: string;
        reset = layer();
        return { reset };
      },
      () => ({ reset: layer('reset') }),
    );
  });

  test('layer with a parent and a provided debugId', () => {
    expectParity(
      'export const providedDebugId = layer({ parent: "papa" }, "utils");',
      () => ({ providedDebugId: layer({ parent: 'papa' }, 'utils') }),
      () => ({ providedDebugId: layer({ parent: 'papa' }, 'utils') }),
    );
  });

  test('createTheme assigned to const', () => {
    expectParity(
      'export const darkTheme = createTheme({}, {});',
      () => ({ darkTheme: createTheme({}, {}) }),
      () => ({ darkTheme: createTheme({}, {}, 'darkTheme') }),
    );
  });

  test('createTheme using destructuring (nested contract)', () => {
    expectParity(
      'export const [theme, vars] = createTheme({ space: { md: "1px" } });',
      () => {
        const [theme, vars] = createTheme({ space: { md: '1px' } });
        return { theme, vars };
      },
      () => {
        const [theme, vars] = createTheme({ space: { md: '1px' } }, 'theme');
        return { theme, vars };
      },
    );
  });

  test('createTheme destructuring when already compiled (scenarios 1-3)', () => {
    // var ref = _slicedToArray(createTheme({}), 2); export var myThemeClass = ref[0], vars = ref[1];
    expectParity(
      'export var myThemeClass = ref[0],\n  vars = ref[1];',
      () => {
        const ref = createTheme({});
        return { myThemeClass: ref[0], vars: ref[1] };
      },
      () => {
        const ref = createTheme({}, 'myThemeClass');
        return { myThemeClass: ref[0], vars: ref[1] };
      },
    );
  });

  test('recipe assigned to const (with base, variants, compound variants)', () => {
    const options = {
      base: { color: 'red' },
      variants: { size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } } },
      compoundVariants: [{ variants: { size: 'sm' as const }, style: { letterSpacing: 1 } }],
    };
    const { strings } = expectParity(
      'export const button = recipe({ ... });',
      () => ({ button: recipe(options) }),
      () => ({ button: recipe(options, 'button') }),
    );
    expect(Object.values(strings).join(' ')).toMatch(re(`mockFilename_button_compound_0__${ID}`));
  });

  test('functions that already supply a debug name are left alone', () => {
    expectParity(
      'export const three = style({}, "myDebugValue");\nexport const four = styleVariants({ red: {} }, "myDebugValue");',
      () => ({
        three: style({ zIndex: 2 }, 'myDebugValue'),
        four: styleVariants({ red: { color: 'red' } }, 'myDebugValue'),
        fourTemplate: styleVariants({ red: { color: 'red' } }, `myDebugValue_${1}`),
      }),
      () => ({
        three: style({ zIndex: 2 }, 'myDebugValue'),
        four: styleVariants({ red: { color: 'red' } }, 'myDebugValue'),
        fourTemplate: styleVariants({ red: { color: 'red' } }, `myDebugValue_${1}`),
      }),
    );
  });

  test('nested call expressions', () => {
    expectParity(
      'export const one = instrument(style({}));\nexport const two = instrument(instrument(style({})));',
      () => ({ one: identity(style({ zIndex: 1 })), two: identity(identity(style({ zIndex: 2 }))) }),
      () => ({ one: identity(style({ zIndex: 1 }, 'one')), two: identity(identity(style({ zIndex: 2 }, 'two'))) }),
    );
  });

  test('instrumentation via sequence expressions', () => {
    const counter = { n: 0 };
    expectParity(
      'export const one = (something++, style({ zIndex: 1 }));',
      // biome-ignore lint/complexity/noCommaOperator: the upstream case is about the comma operator.
      () => ({ one: (counter.n++, style({ zIndex: 1 })) }),
      // biome-ignore lint/complexity/noCommaOperator: the upstream case is about the comma operator.
      () => ({ one: (counter.n++, style({ zIndex: 1 }, 'one')) }),
    );
    expect(counter.n).toBe(2);
  });

  test('theme contracts keep their paths, single-level keys too (createGlobalTheme / createThemeContract / createTheme)', () => {
    const define = () => {
      const [themeClass, themeVars] = createTheme({ brand: 'x', space: { md: '1px' } }, 'themeClass');
      return {
        vars: createGlobalTheme(':root', { foo: 'bar' }),
        contract: createThemeContract({ foo: 'bar', color: { brand: 'x' } }),
        themeClass,
        themeVars,
      };
    };
    const { strings } = expectParity('export const vars = createGlobalTheme(":root", { foo: "bar" });', define, define);
    expect(strings['vars.foo']).toMatch(re(`^var\\(--foo__${ID}\\)$`));
    expect(strings['themeVars.brand']).toMatch(re(`^var\\(--brand__${ID}\\)$`));
  });

  test('createVar with an explicit debugId is kept', () => {
    expectParity(
      'export const accent = createVar("brandAccent");',
      () => ({ accent: createVar('brandAccent') }),
      () => ({ accent: createVar('brandAccent') }),
    );
  });

  test('global APIs get no debug id and are left alone', () => {
    expectParity(
      'globalStyle(...); globalFontFace(...); globalKeyframes(...); globalLayer(...);\nexport const vars = createGlobalThemeContract(...);',
      () => {
        globalStyle('html, body', { margin: 0 });
        globalFontFace('myFont', { src: 'local("Comic Sans MS")' });
        globalKeyframes('myKeyframes', { to: { opacity: 1 } });
        const reset = globalLayer({ parent: 'papa' }, 'my-reset');
        return { reset, vars: createGlobalThemeContract({ foo: 'bar' }) };
      },
      () => {
        globalStyle('html, body', { margin: 0 });
        globalFontFace('myFont', { src: 'local("Comic Sans MS")' });
        globalKeyframes('myKeyframes', { to: { opacity: 1 } });
        const reset = globalLayer({ parent: 'papa' }, 'my-reset');
        return { reset, vars: createGlobalThemeContract({ foo: 'bar' }) };
      },
    );
  });
});

describe('babel-plugin-debug-ids cases we do not match (documented)', () => {
  const ours = (source: string, define: () => Ns) => run(source, define, true);
  const official = (source: string, define: () => Ns) => run(source, define, false);

  test('unexported const: bare file prefix (Babel: "one")', () => {
    const { css } = ours('const one = style({ zIndex: 2 });', () => {
      style({ zIndex: 2 });
      return {};
    });
    expect(css).toMatch(re(`\\.mockFilename__${ID} \\{`));
  });

  test('default export: bare file prefix (Babel: "default")', () => {
    const a = ours('export default style({ zIndex: 2 });', () => ({ default: style({ zIndex: 2 }) }));
    const b = official('', () => ({ default: style({ zIndex: 2 }, 'default') }));
    expect(a.strings.default).toMatch(re(`^mockFilename__${ID}$`));
    expect(b.strings.default).toMatch(re(`^mockFilename_default__${ID}$`));
  });

  test('style returned from a (arrow) function: named after the export that holds the result, if any', () => {
    // Babel names it after the function ("test"); we see the exported value and nothing else.
    const a = ours('const test = () => style({ color: "red" });\nexport const used = test();', () => {
      const fn = () => style({ color: 'red' });
      return { used: fn() };
    });
    expect(a.strings.used).toMatch(re(`^mockFilename_used__${ID}$`));
  });

  test('anonymous style in arrays: index appended (Babel: "height", "height_full")', () => {
    const a = ours('export const height = [style({})];\nexport const deep = { full: [style({})] };', () => ({
      height: [style({ zIndex: 2 })],
      deep: { full: [style({ zIndex: 3 })] },
    }));
    expect(a.strings['height.0']).toMatch(re(`^mockFilename_height_0__${ID}$`));
    expect(a.strings['deep.full.0']).toMatch(re(`^mockFilename_deep_full_0__${ID}$`));
  });

  test('layer with a parent and no debugId: bare file prefix (Babel: "reset")', () => {
    const a = ours('export const reset = layer({ parent: "papa" });', () => ({ reset: layer({ parent: 'papa' }) }));
    const b = official('', () => ({ reset: layer({ parent: 'papa' }, 'reset') }));
    expect(a.strings.reset).toMatch(re(`^papa\\.mockFilename__${ID}$`));
    expect(b.strings.reset).toMatch(re(`^papa\\.mockFilename_reset__${ID}$`));
  });

  // Both found by tests/conformance (fixtures/recipes, tests/compiler/fixtures/recipes).
  test('recipe variant given an existing local class: the class keeps the bare file prefix (Babel: "calm")', () => {
    const a = ours('const calm = style({});\nexport const button = recipe({ variants: { tone: { calm } } });', () => {
      const calm = style({ color: 'red' });
      return { button: recipe({ variants: { tone: { calm } } }) };
    });
    // VE wraps the class in a composition, which the rename names after the export. No
    // selector uses that composition, so the serializer strips it (as the official
    // plugin does) and the export ends up holding the local class with its bare name.
    expect(a.strings['button().0.variantClassNames.tone.calm']).toMatch(
      re(`^mockFilename_button_tone_calm__${ID} mockFilename__${ID}$`),
    );
  });

  test('variants of a local recipe: VE\'s own variant id, no recipe name (Babel: "basic_size_sm")', () => {
    const a = ours('const basic = recipe({ variants: { size: { sm: {} } } });', () => {
      const basic = recipe({ variants: { size: { sm: { color: 'red' } } } });
      return { internal: basic.classNames.variants.size.sm } as Ns;
    });
    expect(a.css).toMatch(re(`\\.mockFilename_size_sm__${ID} \\{`));
  });

  test('recipe without base: base class named after the export (Babel/VE: bare file prefix)', () => {
    const a = ours('export const button = recipe({});', () => ({ button: recipe({}) }));
    const b = official('', () => ({ button: recipe({}, 'button') }));
    expect(a.strings['button().0.defaultClassName']).toMatch(re(`^mockFilename_button__${ID}$`));
    expect(b.strings['button().0.defaultClassName']).toMatch(re(`^mockFilename__${ID}$`));
  });
});

// VE prefixes identifiers that would start with a digit with "_" (normalizeIdentifier):
// `src/2xl.css.ts` gives `_2xl__<hash>`, and Babel's debug id `_2xl_heading__<hash>`.
describe('file and directory names that start with a digit (PR review 2.3)', () => {
  test.each(['src/2xl.css.ts', 'src/pages/404/index.css.ts', '500.css.ts'])('%s', (file) => {
    const { strings } = expectParity(
      'export const heading = style({}); export const sizes = styleVariants({}); export const v = createVar(); export const button = recipe({});',
      () => ({
        heading: style({ fontSize: 24 }),
        sizes: styleVariants({ sm: { fontSize: 12 }, '2x': { fontSize: 32 } }),
        v: createVar(),
        button: recipe({ base: { color: 'red' }, variants: { tone: { calm: { color: 'blue' } } } }),
      }),
      () => ({
        heading: style({ fontSize: 24 }, 'heading'),
        sizes: styleVariants({ sm: { fontSize: 12 }, '2x': { fontSize: 32 } }, 'sizes'),
        v: createVar('v'),
        button: recipe({ base: { color: 'red' }, variants: { tone: { calm: { color: 'blue' } } } }, 'button'),
      }),
      file,
    );
    const debug = file.includes('404') ? '404' : (/(\d\w*)\.css\.ts$/.exec(file)?.[1] as string);
    expect(strings.heading).toMatch(re(`^_${debug}_heading__${ID}$`));
    expect(strings['sizes.2x']).toMatch(re(`^_${debug}_sizes_2x__${ID}$`));
  });

  test('an explicit debug id on such a file is kept', () => {
    const a = run(
      'export const heading = style({}, "title");',
      () => ({ heading: style({}, 'title') }),
      true,
      'src/2xl.css.ts',
    );
    expect(a.strings.heading).toMatch(re(`^_2xl_title__${ID}$`));
  });
});

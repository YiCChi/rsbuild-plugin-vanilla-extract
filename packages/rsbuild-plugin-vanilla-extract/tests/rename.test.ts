// Debug names from exports (design §3), driven by real vanilla-extract code:
// style definitions run under `setAdapter` / `setFileScope` with `identOption: 'debug'`,
// the namespace goes through buildRenameMap, and the assertions read the renamed
// identifiers and the CSS produced from the renamed structured data.
import hash from '@emotion/hash';
import { describe, expect, test } from '@rstest/core';
import { createTheme, createVar, fontFace, keyframes, style, styleVariants } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { buildRenameMap, createStringRenamer, mapDeep } from '../src/rename';
import { getFunctionSerializer } from '../src/serialize';
import { evaluate, type ModuleExports, own, varName } from './helpers/evaluate';

const PKG = 'my-app';
const ID = '[0-9a-z]+';
const re = (pattern: string) => new RegExp(pattern);
const fileHash = (filePath: string, packageName = PKG) => hash(packageName ? `${packageName}${filePath}` : filePath);

/** First `src/<base><n>.css.ts` whose file scope hash satisfies `pred`. */
function findPath(base: string, pred: (h: string) => boolean): string {
  for (let i = 0; i < 1000; i++) {
    const p = `src/${base}${i}.css.ts`;
    if (pred(fileHash(p))) return p;
  }
  throw new Error('no path found');
}

// Same shape as the `names-dev` case of the first prototype (`git show f718207:docs/spike/verify.mjs`).
const CARD_SOURCE = `
import { vars } from './theme.css';
const internal = style({ outline: 'none' });
export const accent = createVar();
export const spin = keyframes({ to: { transform: 'rotate(1turn)' } });
export const font = fontFace({ src: 'local("Arial")' });
export const root = style([internal, { vars: { [accent]: 'red' }, color: vars.color.brand, animation: \`\${spin} 1s\`, fontFamily: font }]);
export { root as alias };
export const explicit = style({ color: 'green' }, 'custom');
export const tone = styleVariants({ info: { color: 'blue' }, danger: [root, { color: accent }] });
export const width = styleVariants({ '1/2': { width: '50%' }, '0.5': { opacity: 0.5 } });
export const card = recipe({ base: [root], variants: { size: { sm: { fontSize: 12 } } }, compoundVariants: [{ variants: { size: 'sm' }, style: { letterSpacing: 1 } }] });
export default style({ color: 'black' });
`;

describe('naming table (debug names)', () => {
  const result = evaluate(
    [
      {
        filePath: 'src/theme.css.ts',
        source: 'export const [themeClass, vars] = createTheme(...);',
        define: () => {
          const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
          return { themeClass, vars };
        },
      },
      {
        filePath: 'src/my.card.css.ts',
        source: CARD_SOURCE,
        define: (imports) => {
          const { vars } = imports['src/theme.css.ts'] as { vars: { color: { brand: string } } };
          const internal = style({ outline: 'none' });
          const accent = createVar();
          const spin = keyframes({ to: { transform: 'rotate(1turn)' } });
          const font = fontFace({ src: 'local("Arial")' });
          const root = style([
            internal,
            { vars: { [accent]: 'red' }, color: vars.color.brand, animation: `${spin} 1s`, fontFamily: font },
          ]);
          const explicit = style({ color: 'green' }, 'custom');
          const tone = styleVariants({ info: { color: 'blue' }, danger: [root, { color: accent }] });
          const width = styleVariants({ '1/2': { width: '50%' }, '0.5': { opacity: 0.5 } });
          const card = recipe({
            base: [root],
            variants: { size: { sm: { fontSize: 12 } } },
            compoundVariants: [{ variants: { size: 'sm' }, style: { letterSpacing: 1 } }],
          });
          const fallback = style({ color: 'black' });
          // `alias` sorts before `root` in alphabetical order; the declared order keeps `root`.
          return { accent, spin, font, root, alias: root, explicit, tone, width, card, default: fallback };
        },
      },
    ],
    PKG,
  );
  const ns = result.ns['src/my.card.css.ts'] ?? {};
  const theme = result.ns['src/theme.css.ts'] ?? {};
  const r = result.rename;

  test('exported style', () => {
    expect(r(own(ns.root))).toMatch(re(`^my_card_root__${ID}$`));
    expect(result.css).toMatch(re(`\\.my_card_root__${ID} \\{`));
  });

  test('createTheme class; contract vars keep their path', () => {
    expect(r(theme.themeClass)).toMatch(re(`^theme_themeClass__${ID}$`));
    expect(r(varName(theme.vars.color.brand))).toMatch(re(`^color-brand__${ID}$`));
    expect(r(varName(theme.vars.space.md))).toMatch(re(`^space-md__${ID}$`));
    expect(result.css).toMatch(re(`\\.theme_themeClass__${ID} \\{\\n  --color-brand__${ID}: hotpink`));
  });

  test('styleVariants, including keys that are not identifiers', () => {
    expect(r(own(ns.tone.info))).toMatch(re(`^my_card_tone_info__${ID}$`));
    expect(r(own(ns.tone.danger))).toMatch(re(`^my_card_tone_danger__${ID}$`));
    // VE itself would emit my_card_width_1\/2__… (escaped); we sanitize the export path.
    expect(r(own(ns.width['1/2']))).toMatch(re(`^my_card_width_1_2__${ID}$`));
    expect(r(own(ns.width['0.5']))).toMatch(re(`^my_card_width_0_5__${ID}$`));
    expect(result.css).not.toMatch(/\.[\w-]*\\/);
    expect(result.css).not.toMatch(/\.my\.card/);
  });

  test('createVar', () => {
    expect(r(varName(ns.accent))).toMatch(re(`^accent__${ID}$`));
    expect(result.css).toMatch(re(`--accent__${ID}: red`));
  });

  test('keyframes and fontFace (quoted family name)', () => {
    expect(r(ns.spin)).toMatch(re(`^my_card_spin__${ID}$`));
    expect(r(ns.font)).toMatch(re(`^"my_card_font__${ID}"$`));
    expect(result.css).toMatch(re(`@keyframes my_card_spin__${ID}`));
    expect(result.css).toMatch(re(`font-family: "my_card_font__${ID}"`));
    expect(result.css).toMatch(re(`animation: my_card_spin__${ID} 1s`));
  });

  test('recipe base, variant and compound variant', () => {
    const cfg = getFunctionSerializer(ns.card)?.args[0] as ModuleExports;
    expect(r(own(cfg.defaultClassName))).toMatch(re(`^my_card_card__${ID}$`));
    expect(r(own(cfg.variantClassNames.size.sm))).toMatch(re(`^my_card_card_size_sm__${ID}$`));
    expect(r(own(cfg.compoundVariants[0][1]))).toMatch(re(`^my_card_card_compound_0__${ID}$`));
  });

  test('explicit debugId is kept', () => {
    expect(own(ns.explicit)).toMatch(re(`^my_card_custom__${ID}$`));
    expect(r(own(ns.explicit))).toBe(own(ns.explicit));
  });

  test('alias: the declared name wins', () => {
    expect(r(own(ns.alias))).toMatch(re(`^my_card_root__${ID}$`));
    expect(result.css).not.toMatch(/my_card_alias__/);
  });

  test('alias: without declared names, ordering falls back to alphabetical', () => {
    const map = buildRenameMap([['src/my.card.css.ts', ns, []]], PKG);
    expect(createStringRenamer(map)(own(ns.root))).toMatch(re(`^my_card_alias__${ID}$`));
  });

  test('unexported style keeps the bare file prefix', () => {
    expect(result.css).toMatch(re(`\\.my_card__${ID} \\{\\n  outline: none`));
  });

  test('default export keeps the bare file prefix', () => {
    expect(r(ns.default)).toMatch(re(`^my_card__${ID}$`));
    expect(result.css).toMatch(re(`\\.my_card__${ID} \\{\\n  color: black`));
  });

  test('every class the exports reference exists in the CSS', () => {
    const tokens = [ns.root, ns.tone.info, ns.tone.danger, ns.width['1/2'], ns.width['0.5'], ns.explicit, ns.default]
      .flatMap((v) => r(v).split(' '))
      .filter(Boolean);
    expect(tokens.length).toBeGreaterThan(7);
    for (const t of tokens) expect(result.css).toContain(`.${t}`);
  });
});

describe('identifier shape', () => {
  const single = (filePath: string, source: string, define: () => Record<string, unknown>, packageName = PKG) => {
    const { ns, rename, css } = evaluate([{ filePath, source, define }], packageName);
    return { ns: ns[filePath] ?? {}, rename, css };
  };

  test('createVar in a file whose hash starts with a letter (no leading "_")', () => {
    const filePath = findPath('letter', (h) => /^[a-z]/.test(h));
    const { ns, rename } = single(filePath, 'export const themeVar', () => ({ themeVar: createVar() }));
    expect(varName(ns.themeVar)).toMatch(re(`^${fileHash(filePath)}${ID}$`));
    expect(rename(String(ns.themeVar))).toMatch(re(`^var\\(--themeVar__${fileHash(filePath)}${ID}\\)$`));
  });

  test('createVar in a file whose hash starts with a digit (VE prepends "_")', () => {
    const filePath = findPath('digit', (h) => /^[0-9]/.test(h));
    const { ns, rename } = single(filePath, 'export const themeVar', () => ({ themeVar: createVar() }));
    expect(varName(ns.themeVar)).toMatch(re(`^_${fileHash(filePath)}${ID}$`));
    expect(rename(String(ns.themeVar))).toMatch(re(`^var\\(--themeVar__${fileHash(filePath)}${ID}\\)$`));
  });

  test('without a package name the hash covers the file path alone', () => {
    const filePath = 'src/button.css.ts';
    const { ns, rename } = single(filePath, 'export const base', () => ({ base: style({}) }), '');
    expect(rename(String(ns.base))).toBe(`button_base__${fileHash(filePath, '')}0`);
  });

  test('index files take the directory name', () => {
    const { ns, rename } = single('src/card/index.css.ts', 'export const base', () => ({ base: style({}) }));
    expect(rename(String(ns.base))).toMatch(re(`^card_base__${ID}$`));
  });

  test('identifiers created by another file are named by that file', () => {
    const { ns, rename } = evaluate(
      [
        { filePath: 'src/a.css.ts', source: 'export const a', define: () => ({ a: style({}) }) },
        {
          filePath: 'src/b.css.ts',
          source: 'export const b; export const again',
          define: (imports) => ({ b: style({}), again: imports['src/a.css.ts']?.a }),
        },
      ],
      PKG,
    );
    expect(rename(String(ns['src/b.css.ts']?.again))).toMatch(re(`^a_a__${ID}$`));
    expect(rename(String(ns['src/b.css.ts']?.b))).toMatch(re(`^b_b__${ID}$`));
  });

  test('a file evaluated twice (two entries) gets the same map', () => {
    const define = () => ({ base: style({}), tone: styleVariants({ x: {} }) });
    const one = evaluate([{ filePath: 'src/x.css.ts', source: 'export const base', define }], PKG);
    const two = evaluate(
      [
        { filePath: 'src/other.css.ts', define: () => ({ y: style({}) }) },
        { filePath: 'src/x.css.ts', source: 'export const base', define },
      ],
      PKG,
    );
    const x1 = one.ns['src/x.css.ts'] ?? {};
    const x2 = two.ns['src/x.css.ts'] ?? {};
    expect(two.rename(String(x2.base))).toBe(one.rename(String(x1.base)));
    expect(two.rename(String(x2.tone.x))).toBe(one.rename(String(x1.tone.x)));
  });
});

describe('createStringRenamer / mapDeep', () => {
  test('respects identifier boundaries, allows the -- of custom properties', () => {
    const r = createStringRenamer(new Map([['my_card__abc0', 'my_card_root__abc0']]));
    expect(r('my_card__abc0 my_card__abc01 x-my_card__abc0 --my_card__abc0 .my_card__abc0:hover')).toBe(
      'my_card_root__abc0 my_card__abc01 x-my_card__abc0 --my_card_root__abc0 .my_card_root__abc0:hover',
    );
  });

  test('longest key first', () => {
    const r = createStringRenamer(
      new Map([
        ['a__x1', 'A__x1'],
        ['a__x10', 'B__x10'],
      ]),
    );
    expect(r('a__x10 a__x1')).toBe('B__x10 A__x1');
  });

  test('empty map is the identity', () => {
    expect(createStringRenamer(new Map())('unchanged')).toBe('unchanged');
  });

  test('mapDeep renames keys and values, leaves other values', () => {
    const r = (s: string) => s.replace('a', 'b');
    expect(mapDeep({ a: ['a', { a: 'a' }], n: 1, z: null }, r)).toEqual({ b: ['b', { b: 'b' }], n: 1, z: null });
  });
});

describe('dotted file names', () => {
  test('nested `my.card.css.ts`: VE writes `my_card`, exports are renamed', () => {
    const filePath = 'src/my.card.css.ts';
    const { ns, rename } = evaluate(
      [{ filePath, source: 'export const root', define: () => ({ root: style({}) }) }],
      PKG,
    );
    expect(String(ns[filePath]?.root)).toMatch(re(`^my_card__${ID}$`));
    expect(rename(String(ns[filePath]?.root))).toMatch(re(`^my_card_root__${ID}$`));
  });

  test('top-level `my.card.css.ts`: VE keeps `my.card`, exports are still renamed', () => {
    const filePath = 'my.card.css.ts';
    const { ns, rename } = evaluate(
      [
        {
          filePath,
          source: 'export const root; export const tone',
          define: () => ({ root: style({}), tone: styleVariants({ info: {} }) }),
        },
      ],
      PKG,
    );
    expect(String(ns[filePath]?.root)).toMatch(re(`^my\\.card__${ID}$`));
    expect(rename(String(ns[filePath]?.root))).toMatch(re(`^my\\.card_root__${ID}$`));
    expect(rename(String(ns[filePath]?.tone.info))).toMatch(re(`^my\\.card_tone_info__${ID}$`));
  });

  test('nested `my.card.css.ts` under @vanilla-extract/css < 1.21.2 (dots kept): renamed, prefix kept', () => {
    const filePath = 'src/my.card.css.ts';
    const h = fileHash(filePath);
    const ns = { root: `my.card__${h}0`, tone: { info: `my.card_info__${h}1` } };
    const map = buildRenameMap([[filePath, ns, ['root', 'tone']]], PKG);
    expect(map.get(`my.card__${h}0`)).toBe(`my.card_root__${h}0`);
    expect(map.get(`my.card_info__${h}1`)).toBe(`my.card_tone_info__${h}1`);
  });
});

describe('export lists name values after their local variable, as Babel does', () => {
  const source = [
    'const root = style({ color: "red" });',
    'export { root as alias };',
    'const a = style({ color: "blue" });',
    'const c = style({ color: "green" });',
    'export { a as b, c };',
    'const d = style({ color: "navy" });',
    'export { d as default };',
  ].join('\n');
  const result = evaluate([
    {
      filePath: 'src/list.css.ts',
      source,
      define: () => {
        const root = style({ color: 'red' });
        const a = style({ color: 'blue' });
        const c = style({ color: 'green' });
        const d = style({ color: 'navy' });
        return { alias: root, b: a, c, default: d };
      },
    },
  ]);
  const ns = result.ns['src/list.css.ts'] as Record<string, string>;
  const name = (k: string) => result.rename(ns[k] as string);

  test.each([
    ['alias', 'root'],
    ['b', 'a'],
    ['c', 'c'],
    ['default', 'd'],
  ])('`%s` is named `%s`', (exported, local) => {
    expect(name(exported)).toMatch(re(`^list_${local}__${ID}$`));
    expect(result.css).toContain(`.${name(exported)} {`);
  });

  test('the exported names do not appear', () => {
    expect(result.css).not.toMatch(/list_(alias|b|default)__/);
  });
});

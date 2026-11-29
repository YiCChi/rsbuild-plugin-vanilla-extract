// Debug class names in development (design §3), through a real dev build.
import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { APP } from './helpers/app';
import { type BuildResult, build, cleanup, css, js, makeFixture } from './helpers/fixture';

afterAll(cleanup);

describe('names-dev', () => {
  let r: BuildResult;
  let c = '';
  let j = '';
  beforeAll(async () => {
    const dir = makeFixture('names-dev', {
      'src/theme.css.ts': APP['src/theme.css.ts'] as string,
      'src/my.card.css.ts': `import { style, styleVariants, createVar, keyframes, fontFace } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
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
`,
      'src/index.ts': `import * as s from './my.card.css';\nimport { themeVar } from './theme.css';\nconsole.log(s, themeVar);\n`,
    });
    r = await build(dir, ['--mode', 'development']);
    c = css(dir);
    j = js(dir);
  });

  test('build passes', () => {
    expect(r.ok, r.log).toBe(true);
  });

  const names: Array<[string, RegExp]> = [
    ['root', /my_card_root__[0-9a-z]+/],
    ['spin', /my_card_spin__[0-9a-z]+/],
    ['font', /my_card_font__[0-9a-z]+/],
    ['explicit debugId kept', /my_card_custom__[0-9a-z]+/],
    ['styleVariants', /my_card_tone_info__[0-9a-z]+/],
    ['styleVariants special keys', /my_card_width_1_2__[0-9a-z]+/],
    ['styleVariants dotted key', /my_card_width_0_5__[0-9a-z]+/],
    ['recipe variant', /my_card_card_size_sm__[0-9a-z]+/],
    ['recipe compound', /my_card_card_compound_0__[0-9a-z]+/],
    ['createVar', /--accent__[0-9a-z]+/],
    ['theme contract var kept', /--color-brand__[0-9a-z]+/],
  ];
  test.each(names)('%s: in CSS and JS', (_label, re) => {
    const m = c.match(re);
    expect(m, `no ${re} in CSS`).toBeTruthy();
    expect(j).toContain(m?.[0].replace(/^--/, ''));
  });

  test('createVar without declaration, letter-leading hash: var(--themeVar__…) in JS', () => {
    expect(j).toMatch(/var\(--themeVar__[0-9a-z]+\)/);
  });

  test('alias does not steal the name (root, not alias)', () => {
    expect(c + j).not.toMatch(/my_card_alias__/);
  });

  test('unexported style keeps file prefix', () => {
    expect(c).toMatch(/\.my_card__[0-9a-z]+ \{\n {2}outline: none/);
  });

  test('no escaped / dotted class names in CSS', () => {
    expect(c).not.toMatch(/\.[\w-]*\\/);
    expect(c).not.toMatch(/\.my\.card/);
  });

  // Every debug class referenced from JS must exist in CSS, unless it is composition-only.
  test('JS class tokens all present in CSS', () => {
    const jsTokens = new Set(
      (j.match(/my_card_[\w-]*__[0-9a-z]+/g) ?? []).filter((t) => !t.includes('_css_ts_') && !t.endsWith('__rspack')),
    );
    expect(jsTokens.size).toBeGreaterThan(0);
    const missing = [...jsTokens].filter((t) => !c.includes(t) && !/card_card__/.test(t));
    expect(missing).toEqual([]);
  });
});

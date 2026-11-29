// A small but realistic design system: global theme tokens, a reset, a recipe-based
// button, layout and typography variants, a card and a form field. Used to measure
// what the virtual CSS requests cost in development output.
const space = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i, `${i * 4}px`]));
const palette = ['gray', 'blue', 'green', 'red', 'amber', 'violet'];
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

export const DESIGN_SYSTEM: Record<string, string> = {
  'src/styles/theme.css.ts': `import { createGlobalTheme, createThemeContract, createTheme } from '@vanilla-extract/css';
export const vars = createGlobalTheme(':root', {
  color: ${JSON.stringify(
    Object.fromEntries(
      palette.flatMap((p, pi) =>
        shades.map((s, si) => [`${p}${s}`, `hsl(${pi * 50} ${40 + si * 5}% ${95 - si * 9}%)`]),
      ),
    ),
  )},
  space: ${JSON.stringify(space)},
  radius: { sm: '2px', md: '4px', lg: '8px', full: '9999px' },
  font: { body: 'system-ui, sans-serif', mono: 'ui-monospace, monospace' },
  fontSize: { xs: '12px', sm: '14px', md: '16px', lg: '20px', xl: '24px', xxl: '32px' },
  shadow: { sm: '0 1px 2px rgb(0 0 0 / 0.05)', md: '0 4px 6px rgb(0 0 0 / 0.1)', lg: '0 10px 15px rgb(0 0 0 / 0.1)' },
});
export const scheme = createThemeContract({ bg: null, fg: null, muted: null, accent: null });
export const lightTheme = createTheme(scheme, { bg: vars.color.gray50, fg: vars.color.gray900, muted: vars.color.gray500, accent: vars.color.blue600 });
export const darkTheme = createTheme(scheme, { bg: vars.color.gray900, fg: vars.color.gray50, muted: vars.color.gray400, accent: vars.color.blue300 });
`,
  'src/styles/reset.css.ts': `import { globalStyle } from '@vanilla-extract/css';
import { vars, scheme } from './theme.css';
globalStyle('*, *::before, *::after', { boxSizing: 'border-box' });
globalStyle('html, body', { margin: 0, padding: 0, background: scheme.bg, color: scheme.fg, fontFamily: vars.font.body });
globalStyle('h1, h2, h3, h4, h5, h6, p, figure, blockquote, dl, dd', { margin: 0 });
globalStyle('ul[role="list"], ol[role="list"]', { listStyle: 'none' });
globalStyle('img, picture, svg, video', { display: 'block', maxWidth: '100%' });
globalStyle('input, button, textarea, select', { font: 'inherit' });
globalStyle('a:not([class])', { textDecorationSkipInk: 'auto', color: scheme.accent });
globalStyle('code, pre', { fontFamily: vars.font.mono });
`,
  'src/styles/layout.css.ts': `import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from './theme.css';
const spaceKeys = ${JSON.stringify(Object.keys(space))} as const;
export const stack = style({ display: 'flex', flexDirection: 'column' });
export const row = style({ display: 'flex', flexDirection: 'row', alignItems: 'center' });
export const gap = styleVariants(Object.fromEntries(spaceKeys.map((k) => [k, { gap: vars.space[k] }])));
export const padding = styleVariants(Object.fromEntries(spaceKeys.map((k) => [k, { padding: vars.space[k] }])));
export const margin = styleVariants(Object.fromEntries(spaceKeys.map((k) => [k, { margin: vars.space[k] }])));
export const container = style({ maxWidth: 1200, marginInline: 'auto', paddingInline: vars.space[4], '@media': { 'screen and (min-width: 768px)': { paddingInline: vars.space[8] } } });
`,
  'src/styles/typography.css.ts': `import { style, styleVariants } from '@vanilla-extract/css';
import { vars, scheme } from './theme.css';
export const text = styleVariants({
  caption: { fontSize: vars.fontSize.xs, color: scheme.muted },
  small: { fontSize: vars.fontSize.sm },
  body: { fontSize: vars.fontSize.md, lineHeight: 1.5 },
  lead: { fontSize: vars.fontSize.lg, lineHeight: 1.4 },
  h3: { fontSize: vars.fontSize.xl, fontWeight: 600 },
  h2: { fontSize: vars.fontSize.xxl, fontWeight: 700 },
});
export const truncate = style({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
export const mono = style({ fontFamily: vars.font.mono });
`,
  'src/styles/button.css.ts': `import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from './theme.css';
export const focusRing = style({ selectors: { '&:focus-visible': { outline: \`2px solid \${vars.color.blue500}\`, outlineOffset: 2 } } });
export const button = recipe({
  base: [focusRing, { display: 'inline-flex', alignItems: 'center', border: 0, borderRadius: vars.radius.md, cursor: 'pointer', transition: 'background 120ms' }],
  variants: {
    tone: {
${palette.map((p) => `      ${p}: { background: vars.color.${p}600, color: vars.color.${p}50, ':hover': { background: vars.color.${p}700 } },`).join('\n')}
    },
    size: { sm: { padding: \`\${vars.space[1]} \${vars.space[2]}\`, fontSize: vars.fontSize.sm }, md: { padding: \`\${vars.space[2]} \${vars.space[4]}\` }, lg: { padding: \`\${vars.space[3]} \${vars.space[6]}\`, fontSize: vars.fontSize.lg } },
    outline: { true: { background: 'transparent', boxShadow: 'inset 0 0 0 1px currentColor' } },
  },
  compoundVariants: [
${palette.map((p) => `    { variants: { tone: '${p}', outline: true }, style: { color: vars.color.${p}700 } },`).join('\n')}
  ],
  defaultVariants: { tone: 'blue', size: 'md' },
});
`,
  'src/styles/card.css.ts': `import { style } from '@vanilla-extract/css';
import { vars, scheme } from './theme.css';
export const card = style({ background: scheme.bg, borderRadius: vars.radius.lg, boxShadow: vars.shadow.md, padding: vars.space[6], ':hover': { boxShadow: vars.shadow.lg } });
export const cardHeader = style({ display: 'flex', justifyContent: 'space-between', marginBottom: vars.space[4] });
export const cardBody = style({ color: scheme.muted, fontSize: vars.fontSize.sm });
export const cardFooter = style({ borderTop: \`1px solid \${vars.color.gray200}\`, marginTop: vars.space[4], paddingTop: vars.space[4] });
`,
  'src/styles/field.css.ts': `import { style, styleVariants } from '@vanilla-extract/css';
import { vars, scheme } from './theme.css';
import { focusRing } from './button.css';
export const label = style({ display: 'block', fontSize: vars.fontSize.sm, fontWeight: 500, marginBottom: vars.space[1] });
export const input = style([focusRing, { width: '100%', padding: vars.space[2], borderRadius: vars.radius.md, border: \`1px solid \${vars.color.gray300}\`, background: scheme.bg, color: scheme.fg, '::placeholder': { color: scheme.muted } }]);
export const state = styleVariants({ error: { borderColor: vars.color.red500 }, success: { borderColor: vars.color.green500 } });
export const hint = style({ fontSize: vars.fontSize.xs, color: scheme.muted, marginTop: vars.space[1] });
`,
  'src/index.ts': `import './styles/reset.css';
import { lightTheme } from './styles/theme.css';
import * as layout from './styles/layout.css';
import * as type from './styles/typography.css';
import { button } from './styles/button.css';
import * as card from './styles/card.css';
import * as field from './styles/field.css';
document.body.className = lightTheme;
document.body.innerHTML = \`<main class="\${layout.container} \${layout.stack} \${layout.gap[4]}">
  <h2 class="\${type.text.h2}">Settings</h2>
  <section class="\${card.card}"><header class="\${card.cardHeader}">Profile</header>
    <label class="\${field.label}">Name</label><input class="\${field.input} \${field.state.error}" />
    <p class="\${field.hint} \${type.truncate}">Required</p>
    <footer class="\${card.cardFooter} \${layout.row} \${layout.gap[2]}">
      <button class="\${button({ tone: 'blue' })}">Save</button><button class="\${button({ tone: 'gray', outline: true, size: 'sm' })}">Cancel</button>
    </footer>
  </section>
</main>\`;
`,
};

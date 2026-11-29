// The style sources shared by several scenarios (same as the first prototype, `git show f718207:docs/spike/verify.mjs`).
export const THEME = `import { createTheme, createVar } from '@vanilla-extract/css';
export const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
export const themeVar = createVar();
`;

export const BUTTON = `import { style, globalStyle } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars, themeClass } from './theme.css';
import { gap } from './tokens';
export const base = style({ padding: vars.space.md, color: vars.color.brand, margin: gap });
globalStyle(\`\${themeClass} \${base} > span\`, { fontWeight: 700 });
export const button = recipe({ base: [base], variants: { size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } } }, defaultVariants: { size: 'sm' } });
`;

export const APP: Record<string, string> = {
  'src/theme.css.ts': THEME,
  'src/button.css.ts': BUTTON,
  'src/tokens.ts': `export const gap = '3px';\n`,
  'src/index.ts': `import { themeClass } from './theme.css';
import { button } from './button.css';
document.body.className = themeClass;
document.body.innerHTML = \`<button class="\${button({ size: 'lg' })}"><span>hi</span></button>\`;
`,
};

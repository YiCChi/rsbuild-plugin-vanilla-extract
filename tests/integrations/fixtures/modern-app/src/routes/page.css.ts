import path from 'node:path';

import { createTheme, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

export const [themeClass, vars] = createTheme({ brand: 'rgb(255, 105, 180)' });

// A Node builtin used at build time.
export const title = style({
  color: vars.brand,
  fontSize: 31,
  selectors: { '&::after': { content: JSON.stringify(path.posix.join('docs', 'guide')) } },
});

export const card = recipe({
  base: { padding: 12 },
  variants: {
    tone: { calm: { backgroundColor: 'rgb(219, 234, 254)' }, loud: { backgroundColor: 'rgb(254, 243, 199)' } },
  },
});

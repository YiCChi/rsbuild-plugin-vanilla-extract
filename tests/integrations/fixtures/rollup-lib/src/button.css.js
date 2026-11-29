import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { vars } from './theme.css.js';

export const label = style({ color: vars.brand, fontWeight: 700 });

export const button = recipe({
  base: { padding: 4 },
  variants: { size: { lg: { fontSize: 20 } } },
});

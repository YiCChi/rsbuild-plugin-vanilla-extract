import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { vars } from './theme.css';

export const label = style({ fontWeight: 700, letterSpacing: '0.02em' });

export const button = recipe({
  base: { color: vars.color.brand, padding: vars.space.md, borderRadius: 4 },
  variants: {
    size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } },
  },
  defaultVariants: { size: 'sm' },
});

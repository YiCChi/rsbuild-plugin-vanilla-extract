import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { vars } from './theme.css';

export const label = style({ fontWeight: 700 });

export const button = recipe({
  base: { color: vars.color.brand, padding: vars.space.md },
  variants: { size: { sm: { fontSize: '12px' }, lg: { fontSize: '20px' } } },
  defaultVariants: { size: 'sm' },
});

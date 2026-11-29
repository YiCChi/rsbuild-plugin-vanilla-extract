import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { marker } from '../marker.css';
import { focusRing } from '../shared.css';
import { vars } from '../theme/theme.css';

export const label = style({ fontWeight: 700, letterSpacing: '0.02em' });

export const button = recipe({
  // outlineOffset overrides focusRing's: the shared CSS must come before the button's.
  base: [focusRing, marker, { color: vars.color.brand, padding: vars.space.md, borderRadius: 4, outlineOffset: 4 }],
  variants: {
    size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } },
  },
  defaultVariants: { size: 'sm' },
});

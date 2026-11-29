import path from 'node:path';

import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

// An asset and a Node builtin, both used at build time.
import icon from './icon.svg';

import { tokens } from '../theme/footer.css';

export const dot = style({
  display: 'inline-block',
  width: 6,
  height: 6,
  borderRadius: '50%',
  backgroundImage: `url(${icon})`,
  selectors: { '&::after': { content: JSON.stringify(path.posix.join('badge', 'dot')) } },
});

export const badge = recipe({
  base: { padding: '2px 8px', borderRadius: 4, fontWeight: 600, color: tokens.accent },
  variants: {
    tone: {
      info: { backgroundColor: 'rgb(219, 234, 254)' },
      warn: { backgroundColor: 'rgb(254, 243, 199)' },
    },
  },
});

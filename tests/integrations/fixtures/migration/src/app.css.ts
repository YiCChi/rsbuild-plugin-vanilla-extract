import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import logo from './logo.svg';

import { vars } from './theme.css';

globalStyle('body', { margin: 0, fontFamily: 'system-ui, sans-serif' });

export const container = style({
  padding: vars.space.md,
  color: vars.color.text,
});

export const logoMark = style({
  width: 32,
  height: 32,
  backgroundImage: `url(${logo})`,
  backgroundSize: 'contain',
});

export const button = recipe({
  base: { border: 'none', borderRadius: 6, color: 'white', background: vars.color.brand },
  variants: {
    size: {
      sm: { padding: vars.space.sm },
      md: { padding: vars.space.md },
    },
  },
  defaultVariants: { size: 'md' },
});

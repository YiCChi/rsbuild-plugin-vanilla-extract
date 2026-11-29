import { style } from '@vanilla-extract/css';
import { focusRing } from '../shared.css';
import { vars } from '../theme/theme.css';
import logo from './logo.svg';

export const card = style([
  focusRing,
  {
    background: `${vars.color.surface} url(${logo}) no-repeat right top`,
    padding: 16,
  },
]);

export const logoUrl = logo;

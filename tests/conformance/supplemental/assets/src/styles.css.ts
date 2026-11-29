// Supplemental fixture (this repository, not upstream): an asset used in CSS and exported.
import { style } from '@vanilla-extract/css';

import logo from './logo.svg';

export const logoUrl = logo;
export const box = style({ width: 48, height: 48, backgroundImage: `url(${logo})`, backgroundSize: 'cover' });

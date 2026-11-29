import { createTheme, globalStyle } from '@vanilla-extract/css';

import { brand } from './tokens';

export const [themeClass, vars] = createTheme({
  color: { brand, text: 'rgb(17, 17, 17)', surface: 'rgb(240, 248, 255)' },
  space: { md: '12px' },
});

globalStyle(`${themeClass} *`, { boxSizing: 'border-box' });

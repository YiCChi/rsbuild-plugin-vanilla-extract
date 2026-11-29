import { createTheme, globalStyle } from '@vanilla-extract/css';

export const [themeClass, vars] = createTheme({
  color: { brand: 'rgb(255, 105, 180)', text: 'rgb(17, 17, 17)' },
  space: { md: '12px' },
});

globalStyle(`${themeClass} *`, { boxSizing: 'border-box' });

import { createTheme, globalStyle } from '@vanilla-extract/css';

export const [themeClass, vars] = createTheme({
  color: { brand: 'rgb(255, 105, 180)' },
  space: { md: '12px' },
});

globalStyle('body', { margin: '7px' });

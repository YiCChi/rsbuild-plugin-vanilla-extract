import { createTheme } from '@vanilla-extract/css';

export const [themeClass, vars] = createTheme({
  color: { brand: '#7c3aed', text: '#1f2937' },
  space: { sm: '8px', md: '16px' },
});

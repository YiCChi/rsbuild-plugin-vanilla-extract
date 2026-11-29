import { createTheme, globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

export const [themeClass, vars] = createTheme({ brand: 'rgb(255, 105, 180)', space: '12px' });

export const label = style({ fontWeight: 700 });

export const button = recipe({
  base: { color: vars.brand, padding: vars.space, border: 'none' },
  variants: {
    size: { sm: { fontSize: '12px' }, lg: { fontSize: '20px' } },
  },
  defaultVariants: { size: 'sm' },
});

globalStyle(`${themeClass} ${label}`, { textTransform: 'uppercase' });

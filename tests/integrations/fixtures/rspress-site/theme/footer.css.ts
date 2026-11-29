import { createGlobalTheme, createTheme, globalStyle, style } from '@vanilla-extract/css';

// Site-wide tokens on :root, used by the docs components too.
export const tokens = createGlobalTheme(':root', { accent: 'rgb(124, 58, 237)' });

export const [footerTheme, footerVars] = createTheme({ rule: 'rgb(124, 58, 237)' });

export const footer = style({ padding: 16, borderTop: `1px solid ${footerVars.rule}` });

globalStyle(`${footer} a`, { color: tokens.accent });

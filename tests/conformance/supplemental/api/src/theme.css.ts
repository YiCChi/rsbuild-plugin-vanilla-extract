// Supplemental fixture (this repository, not upstream): theme APIs.
import {
  assignVars,
  createGlobalTheme,
  createGlobalThemeContract,
  createTheme,
  createThemeContract,
  style,
} from '@vanilla-extract/css';

// A flat contract, exported: its variables are named after the contract's keys.
export const vars = createThemeContract({ color: null, space: null });
export const light = createTheme(vars, { color: 'navy', space: '4px' });
export const global = createGlobalTheme(':root', { brand: 'teal', size: { small: '2px' } });
export const globalContract = createGlobalThemeContract({ accent: 'accent-color' });
createGlobalTheme(':root', globalContract, { accent: 'orange' });
export const dark = style({ vars: assignVars(vars, { color: 'white', space: '8px' }), background: 'black' });
export const box = style({
  color: vars.color,
  padding: vars.space,
  border: `${global.size.small} solid ${global.brand}`,
  outlineColor: globalContract.accent,
});

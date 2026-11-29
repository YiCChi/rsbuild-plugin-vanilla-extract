// Supplemental fixture (this repository, not upstream): a style file with only global
// styles, in a package that declares `"sideEffects": false`.
import { globalStyle } from '@vanilla-extract/css';

globalStyle('body', { outline: '4px solid lime', outlineOffset: '-4px' });

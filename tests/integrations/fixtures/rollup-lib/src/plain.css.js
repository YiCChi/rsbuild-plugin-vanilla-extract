import { style } from '@vanilla-extract/css';

// No recipe: compiled again, it would lose its CSS without an error.
export const plain = style({ letterSpacing: '0.1em' });

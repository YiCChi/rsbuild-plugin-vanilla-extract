import { style } from '@vanilla-extract/css';

// `export default <expression>`
const plain = style({ color: 'red' });
export default plain;
export const named = style({ color: 'blue' });

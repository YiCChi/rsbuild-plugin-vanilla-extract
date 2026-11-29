import { style } from '@vanilla-extract/css';

export const button = style({
  padding: '8px 16px',
  border: 'none',
  borderRadius: 6,
  color: 'white',
  background: 'rebeccapurple',
  ':hover': { background: 'indigo' },
});

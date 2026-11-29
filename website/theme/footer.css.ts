import { style } from '@vanilla-extract/css';

import { tokens } from './tokens.css';

export const footer = style({
  borderTop: '1px solid var(--rp-c-divider-light)',
  padding: '20px 24px 28px',
  textAlign: 'center',
  fontSize: 13,
  lineHeight: 1.6,
  color: tokens.text.muted,
});

export const mark = style({
  display: 'inline-block',
  width: 8,
  height: 8,
  marginRight: 8,
  borderRadius: '50%',
  verticalAlign: 'middle',
  background: tokens.border.layer,
});

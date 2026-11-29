import { globalStyle, style, styleVariants } from '@vanilla-extract/css';

import { tokens } from '../theme/tokens.css';

export const figure = style({
  margin: '24px 0',
  padding: 0,
});

export const list = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 22,
});

const box = style({
  position: 'relative',
  borderRadius: 10,
  padding: '12px 16px',
  borderWidth: 1,
  borderStyle: 'solid',
  color: tokens.text.strong,
  selectors: {
    // The arrow to the next step.
    [`${list} > &:not(:last-child)::after`]: {
      content: '"↓"',
      position: 'absolute',
      left: 24,
      bottom: -21,
      fontSize: 16,
      lineHeight: '20px',
      color: tokens.text.muted,
    },
  },
});

export const step = styleVariants({
  main: [box, { background: tokens.surface.main, borderColor: tokens.border.main }],
  layer: [box, { background: tokens.surface.layer, borderColor: tokens.border.layer, borderStyle: 'dashed' }],
  output: [box, { background: tokens.surface.output, borderColor: tokens.border.output }],
});

export const label = style({
  display: 'block',
  fontSize: 12,
  fontWeight: 600,
  letterSpacing: '0.02em',
  color: tokens.text.muted,
  marginBottom: 4,
});

export const code = style({
  fontFamily: 'var(--rp-font-family-mono, ui-monospace, monospace)',
  fontSize: 13,
  wordBreak: 'break-all',
});

export const note = style({
  display: 'block',
  marginTop: 4,
  fontSize: 14,
  color: tokens.text.muted,
});

export const inner = style({
  listStyle: 'none',
  margin: '8px 0 0',
  padding: 0,
  display: 'grid',
  gap: 6,
});

export const innerItem = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  padding: '6px 10px',
  borderRadius: 6,
  background: 'var(--rp-c-bg)',
  '@media': {
    'screen and (min-width: 720px)': { gridTemplateColumns: 'minmax(0, 18em) minmax(0, 1fr)', columnGap: 12 },
  },
});

globalStyle(`${innerItem} > ${note}`, { marginTop: 0 });
globalStyle(`${innerItem} > ${code}`, { alignSelf: 'start', justifySelf: 'start' });

export const caption = style({
  marginTop: 12,
  fontSize: 13,
  color: tokens.text.muted,
});

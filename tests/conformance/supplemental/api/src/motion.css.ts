// Supplemental fixture (this repository, not upstream): animations and view transitions.
import { createViewTransition, globalKeyframes, globalStyle, keyframes, style } from '@vanilla-extract/css';

export const spin = keyframes({ from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } });
globalKeyframes('fade', { from: { opacity: 0 }, to: { opacity: 1 } });
export const pageTransition = createViewTransition();

// Paused, so that screenshots do not depend on timing.
export const spinner = style({
  width: 20,
  height: 20,
  background: 'slateblue',
  animation: `${spin} 1s linear infinite paused`,
  viewTransitionName: pageTransition,
});
globalStyle(`${spinner} + span`, { animation: 'fade 1s paused' });

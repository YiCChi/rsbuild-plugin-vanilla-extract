// Imported by two style files: its CSS must be emitted once, by its own entry.
import { style } from '@vanilla-extract/css';

import { vars } from './theme/theme.css';

export const focusRing = style({ outline: `2px solid ${vars.color.brand}`, outlineOffset: 2 });

// A class without rules: its file scope has no CSS, so no CSS file, and nothing imports one.
import { style } from '@vanilla-extract/css';

export const marker = style({});

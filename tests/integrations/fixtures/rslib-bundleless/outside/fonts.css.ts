// A style file outside Rslib's bundleless root (src/): no entry emits its CSS, so it
// goes into the CSS file of the style file that imports it.
import { globalStyle } from '@vanilla-extract/css';

globalStyle('html', { lineHeight: '1.5' });

// Only global styles: no exports. The output must keep it (package.json sideEffects).
import { globalStyle } from '@vanilla-extract/css';

globalStyle('body', { margin: 0, fontFamily: 'system-ui, sans-serif' });

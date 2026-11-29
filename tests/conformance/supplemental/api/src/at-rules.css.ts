// Supplemental fixture (this repository, not upstream): at-rules and font faces.
import { createContainer, fontFace, globalLayer, globalStyle, layer, style } from '@vanilla-extract/css';

export const reset = globalLayer('reset');
export const components = layer();
export const panel = createContainer();
export const font = fontFace([
  { src: 'local("Arial")', fontWeight: 400 },
  { src: 'local("Arial Bold")', fontWeight: 700 },
]);

globalStyle('h2', { '@layer': { [reset]: { margin: 0 } } });

export const section = style({
  containerName: panel,
  containerType: 'inline-size',
  fontFamily: font,
  '@supports': { '(display: grid)': { display: 'grid' } },
  '@layer': { [components]: { color: 'purple' } },
});
export const sectionTitle = style({
  '@container': { [`${panel} (min-width: 300px)`]: { fontSize: 24 } },
});

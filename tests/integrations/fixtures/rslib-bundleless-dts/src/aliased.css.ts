import { style } from '@vanilla-extract/css';

// `export { local as default }`
const aliased = style({ color: 'green' });

export { aliased as default };

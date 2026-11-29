// Supplemental fixture (this repository, not upstream): a CommonJS style file.
// rslint-disable-next-line @typescript-eslint/no-require-imports -- the point of this fixture is a CommonJS style file.
const { createVar, style } = require('@vanilla-extract/css');

const color = createVar();

exports.box = style({ vars: { [color]: 'tomato' }, backgroundColor: color, width: 100, height: 40 });
exports.label = style({ color: 'white', fontWeight: 'bold' });

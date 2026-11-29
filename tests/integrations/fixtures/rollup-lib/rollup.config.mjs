// A component library built the way @vanilla-extract/rollup-plugin documents it: one
// module per source file (`dist/button.css.js`), each importing the CSS file of its own
// scope (`./button.css.js.vanilla.css`). See tests/rollup-lib.test.ts.
import { vanillaExtractPlugin } from '@vanilla-extract/rollup-plugin';

export default {
  input: 'src/index.js',
  external: [/^@vanilla-extract\//],
  output: {
    dir: 'dist',
    format: 'esm',
    preserveModules: true,
    preserveModulesRoot: 'src',
    assetFileNames: '[name][extname]',
  },
  plugins: [vanillaExtractPlugin({ identifiers: 'short' })],
};

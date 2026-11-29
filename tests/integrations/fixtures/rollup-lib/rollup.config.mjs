// A component library built the way @vanilla-extract/rollup-plugin documents it: one
// module per source file (`dist/button.css.js`), each importing the CSS file of its own
// scope (`./button.css.js.vanilla.css`). With ROLLUP_DEFAULT_ASSETS, Rollup's default
// asset names (`./assets/button.css.js.vanilla-<hash>.css`); with ROLLUP_HASH_ASSETS,
// names without `.vanilla` (`./<hash>.css`). See tests/rollup-lib.test.ts.
import { vanillaExtractPlugin } from '@vanilla-extract/rollup-plugin';

export default {
  input: 'src/index.js',
  external: [/^@vanilla-extract\//],
  output: {
    dir: 'dist',
    format: 'esm',
    preserveModules: true,
    preserveModulesRoot: 'src',
    ...(process.env.ROLLUP_DEFAULT_ASSETS
      ? {}
      : { assetFileNames: process.env.ROLLUP_HASH_ASSETS ? '[hash][extname]' : '[name][extname]' }),
  },
  plugins: [vanillaExtractPlugin({ identifiers: 'short' })],
};

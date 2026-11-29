import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// A library of plain styles (no recipe): a consumer's vanilla-extract integration would
// compile `*.css.js` output again and find no styles in it (all CSS lost, no error).
export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false }],
  output: { target: 'web', minify: false },
  plugins: [pluginVanillaExtract()],
});

import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// A bundleless library whose style file composes a class of `ui-kit`, a library compiled
// by @vanilla-extract/rollup-plugin (fixtures/rollup-lib). See tests/rollup-lib.test.ts.
export default defineConfig({
  lib: [
    { format: 'esm', bundle: false, dts: false, output: { distPath: { root: './dist/esm' } } },
    {
      format: 'cjs',
      bundle: false,
      dts: false,
      shims: { cjs: { 'import.meta.url': false } },
      output: { distPath: { root: './dist/cjs' } },
    },
  ],
  output: { target: 'web', minify: false },
  plugins: [pluginVanillaExtract()],
});

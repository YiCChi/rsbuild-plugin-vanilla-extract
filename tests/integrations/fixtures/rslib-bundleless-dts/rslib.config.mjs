import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// ESM and CommonJS, both with declarations: see tests/rslib-dts.test.ts. CommonJS
// declarations of a `"type": "module"` package are `.d.cts` with `autoExtension`
// (DTS_NO_AUTO_EXTENSION: without it, `.d.ts`).
const lib = (format) => ({
  format,
  bundle: false,
  dts: format === 'cjs' && !process.env.DTS_NO_AUTO_EXTENSION ? { autoExtension: true } : true,
  output: { distPath: { root: `./dist/${format}` } },
  ...(format === 'cjs' ? { shims: { cjs: { 'import.meta.url': false } } } : {}),
});

export default defineConfig({
  lib: [lib('esm'), lib('cjs')],
  output: { target: 'web', minify: false },
  plugins: [pluginVanillaExtract()],
});

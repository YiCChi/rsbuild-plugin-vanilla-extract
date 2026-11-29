import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// RSLIB_TARGET lets the test build the same library for node (Rslib's default target).
const target = process.env.RSLIB_TARGET ?? 'web';

export default defineConfig({
  lib: [{ format: 'esm', bundle: true, dts: false }],
  output: { target, minify: false },
  plugins: [pluginVanillaExtract()],
});

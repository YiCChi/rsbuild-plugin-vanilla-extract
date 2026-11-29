import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  source: { entry: { index: './src/main.js' } },
  output: { minify: false, distPath: { root: 'dist-rsbuild' } },
  plugins: [pluginVanillaExtract()],
});

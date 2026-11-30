import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// The same source built as an app.
export default defineConfig({
  source: { entry: { index: './src/index.ts' } },
  output: { minify: false, distPath: { root: 'dist-app' } },
  plugins: [pluginVanillaExtract()],
});

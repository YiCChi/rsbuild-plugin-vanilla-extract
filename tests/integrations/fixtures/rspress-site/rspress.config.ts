import { defineConfig } from '@rspress/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  root: 'docs',
  title: 'VE docs',
  ssg: true,
  builderConfig: {
    output: { minify: false },
    plugins: [pluginVanillaExtract()],
  },
});

import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// The form the README shows: the plugin at the top level, no projects.
export default defineConfig({
  plugins: [pluginVanillaExtract()],
  testEnvironment: 'jsdom',
  include: ['tests/**/*.test.ts'],
});

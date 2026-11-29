import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// The app's own config. storybook-builder-rsbuild loads it and adds Storybook's entries.
export default defineConfig({
  plugins: [pluginReact(), pluginVanillaExtract()],
});

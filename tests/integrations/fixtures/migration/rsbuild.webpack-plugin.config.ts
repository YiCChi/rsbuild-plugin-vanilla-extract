import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';

export default defineConfig({
  plugins: [
    pluginReact({
      reactRefreshOptions: {
        exclude: [/\.css\.ts$/],
      },
    }),
  ],
  splitChunks: {
    cacheGroups: {
      vanilla: {
        test: /@vanilla-extract\/webpack-plugin/,
        // make sure that chunks containing modules created by @vanilla-extract/webpack-plugin have stable IDs
        // in development mode to avoid HMR issues
        name: process.env.NODE_ENV === 'development' && 'vanilla',
        chunks: 'all',
      },
    },
  },
  tools: {
    // The URLs of assets imported by style files are already final.
    cssLoader: {
      url: false,
    },
    rspack: {
      plugins: [new VanillaExtractPlugin()],
    },
  },
});

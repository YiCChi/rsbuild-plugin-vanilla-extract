import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';

export default {
  plugins: [vanillaExtractPlugin()],
  logLevel: 'warn',
  build: { minify: false, cssMinify: false, outDir: 'dist-vite' },
};

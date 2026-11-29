import { readFileSync } from 'node:fs';

import { defineConfig } from '@rslib/core';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  lib: [
    {
      format: 'esm',
      syntax: 'es2023',
      // Bundleless: Rspack loads loader.js / css-loader.js by absolute path, so every
      // module stays its own file and resolves its siblings via import.meta.url.
      bundle: false,
      dts: { bundle: false },
    },
  ],
  source: {
    entry: { index: ['./src/**/*.ts', '!./src/**/*.d.ts'] },
    tsconfigPath: './tsconfig.build.json',
    define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) },
  },
  output: {
    target: 'node',
    // The eval-layer runtime is plain JS handed to Rspack by path; ship it byte-for-byte.
    // `minimized: true` keeps the JS minimizer away from the copied files.
    copy: [{ from: './src/runtime', to: 'runtime', info: { minimized: true } }],
  },
});

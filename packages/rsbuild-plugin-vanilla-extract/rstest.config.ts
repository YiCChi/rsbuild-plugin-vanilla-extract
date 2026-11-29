import { readFileSync } from 'node:fs';

import { defineConfig } from '@rstest/core';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testEnvironment: 'node',
  // Resolve like Node does. With the bundler's `module` condition, the test file would
  // externalize vanilla-extract's ESM build while @vanilla-extract/recipes (loaded by
  // Node) pulls in the CJS build: two adapter / file scope instances.
  resolve: { conditionNames: ['node', 'import', 'default'] },
  source: { define: { __PLUGIN_VERSION__: JSON.stringify(pkg.version) } },
});

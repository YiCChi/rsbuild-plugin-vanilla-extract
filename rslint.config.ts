import { defineConfig, globalIgnores, js, ts } from '@rslint/core';

// One config for the whole workspace: the plugin, the test packages, the website and
// scripts/ share the same rules and one `rslint` run covers them all.
export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/doc_build/**',
    '.pack/**',
    // vanilla-extract's own test fixtures, copied verbatim.
    'tests/conformance/upstream/**',
  ]),
  js.configs.recommended,
  ts.configs.recommended,
]);

import { defineConfig } from '@rstest/core';

export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testEnvironment: 'node',
  output: { bundleDependencies: ['@rsbuild-plugin-vanilla-extract/harness'] },
  // Every test drives real CLIs in child processes (and a browser for the rendered checks).
  testTimeout: 180_000,
  hookTimeout: 300_000,
});

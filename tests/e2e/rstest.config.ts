import { defineConfig } from '@rstest/core';

export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testEnvironment: 'node',
  // Every test drives real rsbuild processes (and a browser for HMR).
  testTimeout: 120_000,
  hookTimeout: 120_000,
});

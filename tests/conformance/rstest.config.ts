import { defineConfig } from '@rstest/core';

export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testEnvironment: 'node',
  // One beforeAll builds every fixture (child processes) and opens them in Chromium.
  testTimeout: 120_000,
  hookTimeout: 300_000,
});

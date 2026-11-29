import { defineConfig } from '@rstest/core';

export default defineConfig({
  include: ['tests/**/*.test.ts'],
  testEnvironment: 'node',
  testTimeout: 60_000,
  hookTimeout: 120_000,
});

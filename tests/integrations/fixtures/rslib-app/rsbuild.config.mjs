import { defineConfig } from '@rsbuild/core';

// No vanilla-extract plugin: the library ships compiled JS and CSS.
export default defineConfig({ output: { minify: false } });

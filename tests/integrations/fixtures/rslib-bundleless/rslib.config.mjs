import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

// The tests write variants of this config (formats, targets, redirect, dts) through
// LIB_VARIANT: see tests/rslib-bundleless.test.ts.
const variant = JSON.parse(process.env.LIB_VARIANT ?? '{}');

export default defineConfig({
  ...(variant.mode ? { mode: variant.mode } : {}),
  lib: variant.lib ?? [
    { format: 'esm', bundle: false, dts: true, output: { distPath: { root: './dist/esm' } } },
    // Rslib's import.meta.url shim for CommonJS requires 'url': not for a web library.
    {
      format: 'cjs',
      bundle: false,
      shims: { cjs: { 'import.meta.url': false } },
      output: { distPath: { root: './dist/cjs' } },
    },
  ],
  output: {
    target: variant.target ?? 'web',
    minify: variant.minify ?? false,
    ...variant.output,
    // JSON has no RegExp: a user external for every CSS request.
    ...(variant.cssExternal ? { externals: [/\.css$/] } : {}),
  },
  ...(variant.tools ? { tools: variant.tools } : {}),
  plugins: [pluginVanillaExtract(variant.plugin)],
});

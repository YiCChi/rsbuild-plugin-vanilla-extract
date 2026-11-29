import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

const plugins = [pluginVanillaExtract()];

// Rstest builds tests for target `node`, where Rsbuild emits no CSS (class names only).
// For DOM tests that need the styles, emit CSS and inject it with style-loader.
const injectCss = {
  name: 'inject-css',
  setup(api) {
    api.modifyEnvironmentConfig((config) => {
      config.output.emitCss = true;
      config.output.injectStyles = true;
    });
  },
};

const dom = ['tests/**/*.test.ts', 'tests/**/*.dom.ts'];

export default defineConfig({
  projects: [
    { name: 'node', testEnvironment: 'node', include: ['tests/**/*.test.ts'], plugins },
    { name: 'jsdom', testEnvironment: 'jsdom', include: dom, plugins, env: { VE_PROJECT: 'jsdom' } },
    { name: 'happy-dom', testEnvironment: 'happy-dom', include: dom, plugins, env: { VE_PROJECT: 'happy-dom' } },
    {
      name: 'jsdom-css',
      testEnvironment: 'jsdom',
      include: dom,
      plugins: [...plugins, injectCss],
      env: { VE_PROJECT: 'jsdom-css' },
    },
    {
      name: 'happy-dom-css',
      testEnvironment: 'happy-dom',
      include: dom,
      plugins: [...plugins, injectCss],
      env: { VE_PROJECT: 'happy-dom-css' },
    },
  ],
});

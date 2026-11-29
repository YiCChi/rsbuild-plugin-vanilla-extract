import { appTools, defineConfig } from '@modern-js/app-tools';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [appTools()],
  builderPlugins: [pluginVanillaExtract()],
  output: { minify: false },
  server: { ssr: true },
});

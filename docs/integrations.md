# Integrations

Configure `pluginVanillaExtract()` with Rstack frameworks and tools. For building component libraries with Rslib, see [rslib.md](./rslib.md).

## Rspress

Register the plugin inside `builderConfig.plugins` in `rspress.config.ts`:

```ts fixture="rspress-site/rspress.config.ts"
// rspress.config.ts
import { defineConfig } from '@rspress/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  builderConfig: {
    plugins: [pluginVanillaExtract()],
  },
});
```

Style files work in components imported from MDX and inside `theme/`. The SSG build renders pages in a Node environment without emitting duplicate CSS; the generated HTML carries the client bundle's class names and links its stylesheet. For dark mode, target the `dark` class Rspress sets on `<html>` (`createGlobalTheme('html.dark', ...)`).

## Storybook

`storybook-rsbuild` loads the project's `rsbuild.config.ts` automatically:

```ts fixture="storybook/rsbuild.config.ts"
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginReact(), pluginVanillaExtract()],
});
```

If your project does not have an `rsbuild.config.ts`, register the plugin via `rsbuildFinal` in `.storybook/main.ts` instead. Registering it in both places throws a duplicate-registration error (`registered more than once`):

```ts fixture="storybook/.storybook/main.ts"
// .storybook/main.ts
import { mergeRsbuildConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
import type { StorybookConfig } from 'storybook-react-rsbuild';

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.tsx'],
  framework: 'storybook-react-rsbuild',
  rsbuildFinal: (config) => mergeRsbuildConfig(config, { plugins: [pluginVanillaExtract()] }),
};

export default config;
```

## Rstest

Register `pluginVanillaExtract()` in `rstest.config.ts` (top-level `plugins` or per-project in `projects`). Tests receive real debug class names without `@vanilla-extract/jest-transform`:

```ts fixture="rstest-project/rstest.config.ts"
// rstest.config.ts
import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

Because Rstest defaults to `target: 'node'`, no CSS is emitted to the DOM. For DOM tests that assert computed styles, enable `output.emitCss` and `output.injectStyles`:

```ts fixture="rstest-project/rstest.config.ts"
// rstest.config.ts
import type { RsbuildPlugin } from '@rsbuild/core';
import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

const injectCss: RsbuildPlugin = {
  name: 'inject-css',
  setup(api) {
    api.modifyEnvironmentConfig((config) => {
      config.output.emitCss = true;
      config.output.injectStyles = true;
    });
  },
};

export default defineConfig({
  testEnvironment: 'happy-dom',
  plugins: [pluginVanillaExtract(), injectCss],
});
```

Note that `jsdom` returns `var(--…)` from `getComputedStyle` for theme variables, whereas `happy-dom` resolves their values.

## Modern.js

Add `pluginVanillaExtract()` to `builderPlugins` in `modern.config.ts`:

```ts fixture="modern-app/modern.config.ts"
// modern.config.ts
import { appTools, defineConfig } from '@modern-js/app-tools';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [appTools()],
  builderPlugins: [pluginVanillaExtract()],
  server: { ssr: true },
});
```

With SSR enabled, the server bundle receives the client's class names without duplicating CSS, and the server-rendered HTML links each route's stylesheet.

## Rsdoctor

Rsbuild registers `@rsdoctor/rspack-plugin` automatically when `RSDOCTOR=true` is set and the package is installed.

Because each style file produces a virtual CSS module keyed to its `.css.ts` path, Rsdoctor emits `E1007 TREE-SHAKING-SIDE-EFFECTS-ONLY` once per file scope. To silence that warning, register `RsdoctorRspackPlugin` manually when `RSDOCTOR=true` (Rsbuild will then skip its own registration) and ignore `.css.ts`:

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { RsdoctorRspackPlugin } from '@rsdoctor/rspack-plugin';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
  tools: {
    rspack: {
      plugins:
        process.env.RSDOCTOR === 'true'
          ? [
              // `<[]>`: inferring it, TypeScript 7 gives up on Rsdoctor's rule types (TS2321).
              new RsdoctorRspackPlugin<[]>({
                linter: { rules: { 'tree-shaking-side-effects-only': ['Warn', { ignore: ['.css.ts'] }] } },
              }),
            ]
          : [],
    },
  },
});
```

# Integrations

Each configuration below is built through the tool's CLI by
`tests/integrations/tests/docs.test.ts`. Rslib has its own page: [rslib.md](./rslib.md).

## Rspress

CI builds this with `rspress build` and runs `rspress dev`.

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

Style files work in components used from MDX and in `theme/`. The SSG build renders pages in
a node environment without CSS; the HTML carries the class names of the client bundle, whose
CSS the pages link. For dark mode, target the `dark` class Rspress sets on `<html>`
(`createGlobalTheme('html.dark', ...)`).

## Storybook

CI runs `storybook build` and `storybook dev` with storybook-react-rsbuild.
storybook-rsbuild loads the project's Rsbuild config:

```ts fixture="storybook/rsbuild.config.ts"
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginReact(), pluginVanillaExtract()],
});
```

Without that file, add the plugin in `.storybook/main.ts`. Doing both is an error
(`registered more than once`).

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

CI runs it in `node`, `jsdom` and `happy-dom` environments. Tests get the real class names
(debug names: Rstest builds in development mode). `@vanilla-extract/jest-transform` is not
needed. Registering the plugin per project in `projects` works too.

```ts fixture="rstest-project/rstest.config.ts"
// rstest.config.ts
import { defineConfig } from '@rstest/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
});
```

Rstest builds for `target: 'node'`, so no CSS reaches the document. For DOM tests that read
computed styles, emit and inject it:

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

jsdom returns `var(--…)` from `getComputedStyle` for values that come from a theme
variable; happy-dom resolves them.

## Modern.js

CI builds this with SSR. The server bundle has the client's class names and no
CSS; the server-rendered HTML links the CSS of its route.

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

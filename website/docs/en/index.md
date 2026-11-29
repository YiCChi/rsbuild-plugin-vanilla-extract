---
pageType: home
title: rsbuild-plugin-vanilla-extract
hero:
  name: rsbuild-plugin-vanilla-extract
  text: vanilla-extract for Rsbuild
  tagline: Style files are compiled and evaluated inside the Rspack compilation. No Babel, no esbuild, one runtime dependency.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Migrate from the webpack plugin
      link: /guide/migration
features:
  - title: One compilation
    details: '.css.ts files run through this.importModule in a dedicated layer of the same Rspack compilation: your aliases, source.define, tsconfig paths, file watching and persistent cache apply.'
    link: /guide/how-it-works
  - title: No compiler among the dependencies
    details: The sole runtime dependency is @emotion/hash. No Babel, no esbuild, no @vanilla-extract/integration, no parser, no native binary.
    link: /guide/introduction
  - title: Same production class names
    details: Production builds give the class names, CSS and JS of @vanilla-extract/webpack-plugin, checked on vanilla-extract's own test fixtures.
    link: /guide/differences
  - title: Rsbuild's CSS pipeline
    details: The CSS of each file scope is a virtual module that Lightning CSS, CSS extraction and HMR handle like any .css file.
    link: /guide/how-it-works
  - title: The Rstack tools
    details: Tested with Rslib (bundle and bundleless libraries), Rstest, Rspress, storybook-rsbuild and Modern.js, through their real CLIs.
    link: /guide/integrations/rslib
  - title: Environments and SSR
    details: Web and node environments get the same class names; node targets get no CSS, like any other CSS file.
    link: /guide/how-it-works#environments
---

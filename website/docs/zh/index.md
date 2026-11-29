---
pageType: home
title: rsbuild-plugin-vanilla-extract
hero:
  name: rsbuild-plugin-vanilla-extract
  text: 面向 Rsbuild 的 vanilla-extract
  tagline: 样式文件在 Rspack 编译内编译和求值。不需要 Babel，不需要 esbuild，只有一个运行时依赖。
  actions:
    - theme: brand
      text: 快速开始
      link: /zh/guide/getting-started
    - theme: alt
      text: 从 webpack 插件迁移
      link: /zh/guide/migration
features:
  - title: 同一个编译
    details: '.css.ts 文件通过 this.importModule 在同一个 Rspack 编译的专用 layer 里执行：你的 alias、source.define、tsconfig paths、文件监听和持久化缓存都生效。'
    link: /zh/guide/how-it-works
  - title: 依赖里没有编译器
    details: 唯一的运行时依赖是 @emotion/hash。没有 Babel、esbuild、@vanilla-extract/integration，没有 parser，也没有原生二进制。
    link: /zh/guide/introduction
  - title: 生产环境类名一致
    details: 生产构建的类名、CSS 和 JS 与 @vanilla-extract/webpack-plugin 一致，用 vanilla-extract 自己的测试 fixture 验证。
    link: /zh/guide/differences
  - title: Rsbuild 的 CSS 管线
    details: 每个 file scope 的 CSS 是一个虚拟模块，Lightning CSS、CSS 抽取和 HMR 像处理普通 .css 文件一样处理它。
    link: /zh/guide/how-it-works
  - title: Rstack 工具链
    details: 通过真实的 CLI 测试了 Rslib（bundle 和 bundleless 组件库）、Rstest、Rspress、storybook-rsbuild 和 Modern.js。
    link: /zh/guide/integrations/rslib
  - title: Environments 与 SSR
    details: web 和 node environment 得到相同的类名；node target 不产出 CSS，和其他 CSS 文件一样。
    link: /zh/guide/how-it-works#environments
---

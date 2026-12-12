---
"rsbuild-plugin-vanilla-extract": patch
---

Lower the `@vanilla-extract/css` peer range from `^1.21.0` to `^1.17.1`, the oldest version `@vanilla-extract/webpack-plugin` 2.3.17 runs on. On `@vanilla-extract/css` before 1.21.2, development class names of nested files with dots in their name (`src/my.card.css.ts`) are now named after their exports too.

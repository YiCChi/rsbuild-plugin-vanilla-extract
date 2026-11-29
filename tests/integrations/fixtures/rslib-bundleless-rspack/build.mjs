// A bare Rspack build (no Rsbuild, no vanilla-extract plugin) that requires the
// library's CommonJS output and handles its CSS imports with Rspack's own CSS support.
import { rspack } from '@rsbuild/core';

const compiler = rspack({
  context: import.meta.dirname,
  mode: 'production',
  entry: './src/index.cjs',
  output: { path: `${import.meta.dirname}/dist`, clean: true },
  experiments: { css: true },
  module: {
    rules: [
      { test: /\.css$/, type: 'css' },
      { test: /\.svg$/, type: 'asset/resource' },
    ],
  },
  plugins: [new rspack.HtmlRspackPlugin()],
});

compiler.run((err, stats) => {
  if (err) throw err;
  console.log(stats.toString({ colors: false, preset: 'errors-warnings' }));
  compiler.close(() => {
    if (stats.hasErrors()) process.exitCode = 1;
  });
});

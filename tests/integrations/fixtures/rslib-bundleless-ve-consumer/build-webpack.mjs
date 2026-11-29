// webpack 5 through its API (no CLI): exit code 1 on errors.
import webpack from 'webpack';

import config from './webpack.config.mjs';

webpack(config, (err, stats) => {
  if (err) throw err;
  console.log(stats.toString({ colors: false, preset: 'errors-warnings' }));
  if (stats.hasErrors()) process.exitCode = 1;
});

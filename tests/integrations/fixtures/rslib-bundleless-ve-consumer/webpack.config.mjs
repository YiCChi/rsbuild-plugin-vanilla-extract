import { VanillaExtractPlugin } from '@vanilla-extract/webpack-plugin';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';

export default {
  mode: 'production',
  context: import.meta.dirname,
  entry: './src/main.js',
  optimization: { minimize: false },
  output: { path: `${import.meta.dirname}/dist-webpack`, clean: true },
  module: {
    rules: [
      { test: /\.css$/, use: [MiniCssExtractPlugin.loader, 'css-loader'] },
      { test: /\.svg$/, type: 'asset/resource' },
    ],
  },
  plugins: [new VanillaExtractPlugin(), new MiniCssExtractPlugin()],
};

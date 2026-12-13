const path = require('path');
const {merge} = require('webpack-merge');
const common = require('./webpack.common.js');

module.exports = merge(common, {
  entry: './src/app.js',
  target: 'electron-main',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'main.js'
  },
  // __dirname を dist/ の実パスのままにする（posts や icons をそこから辿るため）
  node: {
    __dirname: false,
    __filename: false
  }
});

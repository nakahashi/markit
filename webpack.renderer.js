const path = require('path');
const {merge} = require('webpack-merge');
const CopyPlugin = require('copy-webpack-plugin');
const common = require('./webpack.common.js');

// レンダラーは nodeIntegration 無しのただのWebページとしてビルドし、
// ファイル操作などは preload 経由でメインプロセスに頼む。
module.exports = merge(common, {
  entry: './src/renderer/post.js',
  target: 'web',
  output: {
    path: path.resolve(__dirname, 'dist/renderer'),
    filename: 'post.js'
  },
  module: {
    rules: [
      {
        test: /\.scss$/,
        use: ['style-loader', 'css-loader', 'sass-loader']
      }
    ]
  },
  plugins: [
    new CopyPlugin({
      patterns: [{from: 'src/renderer/post.html', to: 'post.html'}]
    })
  ]
});

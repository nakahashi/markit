// main / preload / renderer をまとめてビルドする（scss のビルドと HTML のコピーも含む）

const {merge} = require('webpack-merge');
const main = require('./webpack.main.js');
const preload = require('./webpack.preload.js');
const renderer = require('./webpack.renderer.js');

const dev = {
  mode: 'development',
  devtool: 'inline-source-map'
};

module.exports = [main, preload, renderer].map((config) => merge(config, dev));

// main / preload / renderer で共通の設定
module.exports = {
  module: {
    rules: [
      {
        test: /\.js$/,
        exclude: /node_modules/,
        use: 'babel-loader' // 設定は babel.config.json
      }
    ]
  }
};

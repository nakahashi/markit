// テスト中にアプリが前面に出て、作業中のアプリからフォーカスを奪わないようにする。
// fixtures.ts が Electron の -r で、アプリ本体より先に読み込む。
// 本物のフォーカスは当てないので、「フォーカスのあるウィンドウ」はここで覚えておいて返す
const {app, BrowserWindow} = require('electron');

// Dock に出さず、起動しても前面に出ないアプリにする
if (process.platform === 'darwin') {
  app.setActivationPolicy('accessory');
}

let focused = null;

// 本物と同じく、表示したウィンドウとフォーカスを当てたウィンドウを「フォーカスのあるウィンドウ」にする
BrowserWindow.prototype.show = function () {
  this.showInactive();
  focused = this;
};
BrowserWindow.prototype.focus = function () {
  focused = this;
};
BrowserWindow.getFocusedWindow = () => focused && !focused.isDestroyed() ? focused : null;

// Tray に設定したメニューは Electron から読み出せないので、テストで項目を調べられるように覚えておく。
// fixtures.ts が Electron の -r で、アプリ本体より先に読み込む
const {Tray} = require('electron');

// oxlint-disable-next-line typescript/unbound-method -- 下で this を渡して呼ぶ
const setContextMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  globalThis.trayMenu = menu;
  setContextMenu.call(this, menu);
};

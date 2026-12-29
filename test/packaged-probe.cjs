// 配布版として起動したアプリの様子を、標準出力に書き出す。
// 配布版は Playwright が使うデバッグ用のポートを開かないので、app.spec.ts が Electron の -r でこれを読み込んで調べる
const {app, Menu} = require('electron');

let settingsOpened = false;
app.on('web-contents-created', (_event, webContents) => {
  webContents.on('did-finish-load', () => {
    console.log(`packaged=${app.isPackaged} loaded=${webContents.getURL()}`);
    // 付箋の画面が開いたら、設定の画面も開く
    if (!settingsOpened) {
      settingsOpened = true;
      Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === '設定...').click();
    }
  });
});

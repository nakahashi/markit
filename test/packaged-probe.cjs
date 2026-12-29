// 配布版として起動したアプリの様子を、標準出力に書き出す。
// 配布版は Playwright が使うデバッグ用のポートを開かないので、app.spec.ts が Electron の -r でこれを読み込んで調べる
const {app, dialog, Menu, net} = require('electron');

// 配布版は新しい版を確認するので、本物の GitHub に接続せず、PROBE_LATEST_VERSION の版が公開されていることにする
net.fetch = (url) => {
  console.log('fetch=', url);
  return Promise.resolve(Response.json({
    tag_name: `v${process.env.PROBE_LATEST_VERSION ?? '0.0.0'}`,
    assets: [{name: 'markit-mac-arm64.dmg', size: 1, digest: `sha256:${'0'.repeat(64)}`}]
  }));
};
// 本物のダイアログで止まらないよう、内容を書き出してキャンセルを選んだことにする
dialog.showMessageBox = (options) => {
  console.log(`dialog=${options.message} [${options.buttons}]`);
  return Promise.resolve({response: options.cancelId, checkboxChecked: false});
};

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

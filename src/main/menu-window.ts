import {app, BrowserWindow, nativeTheme, type IpcMain} from 'electron';
import path from 'path';
import {devServerUrl} from './dev-server';

// メニューのウィンドウから頼まれる操作
export interface MenuHandlers {
  newPost: () => void;
  // 「アーカイブから戻す」のメニューを、window の上に出す
  showRestoreMenu: (window: BrowserWindow) => void;
  openSettings: () => void;
  quit: () => void;
}

const CONTENT_SIZE = {width: 260, height: 240};

// Windows で付箋が 1 枚もないときに、タスクバーに残るためのウィンドウ。
// 起動中のアプリがタスクバーに出るにはウィンドウが要るため、付箋のかわりにメニューを並べて用意する。
// ユーザーが閉じても、タスクバーから消えないよう最小化するだけにする
export default class MenuWindow {
  #window: BrowserWindow | null = null;
  #handlers: MenuHandlers;
  #quitting = false;
  // 読み込みが終わったときに表示するか（false なら最小化する）
  #visible = false;

  constructor(handlers: MenuHandlers) {
    this.#handlers = handlers;
    app.on('before-quit', () => {
      this.#quitting = true;
    });
  }

  registerIpc(ipcMain: IpcMain) {
    // メニューのウィンドウ以外（付箋の画面など）からは受け付けない
    const fromMenu = (sender: Electron.WebContents) => this.#window?.webContents === sender;
    ipcMain.on('menu:new-post', (e) => {
      if (fromMenu(e.sender)) {
        this.#handlers.newPost();
      }
    });
    ipcMain.on('menu:restore', (e) => {
      if (fromMenu(e.sender) && this.#window) {
        this.#handlers.showRestoreMenu(this.#window);
      }
    });
    ipcMain.on('menu:settings', (e) => {
      if (fromMenu(e.sender)) {
        this.#handlers.openSettings();
      }
    });
    ipcMain.on('menu:quit', (e) => {
      if (fromMenu(e.sender)) {
        this.#handlers.quit();
      }
    });
  }

  // このウィンドウか
  is(window: BrowserWindow): boolean {
    return window === this.#window;
  }

  // 付箋が 0 枚になったので、タスクバーに残るウィンドウを用意する。
  // visible が false のときは、作業の邪魔をしないよう最小化した状態にする。
  // すでにあれば、visible が true のときだけ前に出す
  prepare(visible: boolean) {
    // 終了で付箋が閉じていくときに、ウィンドウを作らない
    if (this.#quitting) {
      return;
    }
    if (this.#window) {
      if (visible) {
        // 読み込みの途中なら、終わったときに最小化しないようにする
        this.#visible = true;
        if (this.#window.isMinimized()) {
          this.#window.restore();
        }
        this.#window.show();
      }
      return;
    }

    const window = new BrowserWindow({
      title: app.name,
      ...CONTENT_SIZE, useContentSize: true,
      resizable: false, minimizable: true, maximizable: false, fullscreenable: false,
      // 画面の背景（menu.scss の --bg）と揃えて、表示するまでの白い光りを出さない
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ececec',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/menu.js')
      }
    });
    this.#window = window;
    this.#visible = visible;
    // Windows でもメニューのショートカットを使えるよう、メニューは外さずに隠す
    window.setMenuBarVisibility(false);
    // メニューバーの高さを足して開くので、隠した分だけ余る高さを戻す
    window.setContentSize(CONTENT_SIZE.width, CONTENT_SIZE.height);

    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む
    if (devServerUrl) {
      void window.loadURL(`${devServerUrl}/menu.html`);
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/menu.html'));
    }
    window.once('ready-to-show', () => {
      if (this.#visible) {
        window.show();
      } else {
        // 表示せずに最小化すると、タスクバーにだけ出る
        window.minimize();
      }
    });

    // このウィンドウからほかのページへは移らない（移った先にも preload の API が公開されるため）
    window.webContents.on('will-navigate', (event, url) => {
      if (url !== window.webContents.getURL()) {
        event.preventDefault();
      }
    });
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));

    // 閉じるとタスクバーから消えるので、終了のとき以外は最小化にする
    window.on('close', (event) => {
      if (!this.#quitting && this.#window === window) {
        event.preventDefault();
        window.minimize();
      }
    });
    window.on('closed', () => {
      if (this.#window === window) {
        this.#window = null;
      }
    });
  }

  // 付箋が開いたので、ウィンドウを消す
  dismiss() {
    const window = this.#window;
    if (window && !window.isDestroyed()) {
      this.#window = null;
      window.destroy();
    }
  }
}

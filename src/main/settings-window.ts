import {BrowserWindow, nativeTheme, type IpcMain} from 'electron';
import path from 'path';
import {devServerUrl} from './dev-server';
import {parseFont} from '../shared/font';
import {isPostColor, type PostColor, type PostFont, type Settings} from '../shared/types';

// 設定の画面から頼まれる操作。設定そのものはメインプロセス（index.ts / PostManager）が持つ
export interface SettingsHandlers {
  get: () => Settings;
  selectFolder: () => Promise<void>;
  openFolder: () => void;
  setConfirmPermanentDelete: (confirm: boolean) => void;
  setNewPostColor: (color: PostColor) => void;
  setNewPostFont: (font: PostFont) => void;
  cleanUnusedImages: (parent: BrowserWindow | null) => Promise<void>;
}

const CONTENT_SIZE = {width: 520, height: 402};

// 設定のウィンドウ。開くのは 1 枚だけで、開いているときにもう一度開こうとしたら前に出す
export default class SettingsWindow {
  #window: BrowserWindow | null = null;
  #handlers: SettingsHandlers;

  constructor(handlers: SettingsHandlers) {
    this.#handlers = handlers;
  }

  registerIpc(ipcMain: IpcMain) {
    // 設定のウィンドウ以外（付箋の画面）からは受け付けない
    const fromSettings = (sender: Electron.WebContents) => this.#window?.webContents === sender;
    ipcMain.handle('settings:get', (e) => {
      if (!fromSettings(e.sender)) {
        throw new Error('設定のウィンドウではないウィンドウからの呼び出しです');
      }
      return this.#handlers.get();
    });
    ipcMain.on('settings:select-folder', (e) => {
      if (fromSettings(e.sender)) {
        void this.#handlers.selectFolder();
      }
    });
    ipcMain.on('settings:open-folder', (e) => {
      if (fromSettings(e.sender)) {
        this.#handlers.openFolder();
      }
    });
    ipcMain.on('settings:clean-unused-images', (e) => {
      if (fromSettings(e.sender)) {
        void this.#handlers.cleanUnusedImages(this.#window);
      }
    });
    ipcMain.on('settings:set-confirm-permanent-delete', (e, confirm: unknown) => {
      if (fromSettings(e.sender) && typeof confirm === 'boolean') {
        this.#handlers.setConfirmPermanentDelete(confirm);
      }
    });
    ipcMain.on('settings:set-new-post-color', (e, color: unknown) => {
      if (fromSettings(e.sender) && isPostColor(color)) {
        this.#handlers.setNewPostColor(color);
      }
    });
    ipcMain.on('settings:set-new-post-font', (e, font: unknown) => {
      if (fromSettings(e.sender)) {
        this.#handlers.setNewPostFont(parseFont(font));
      }
    });
  }

  // このウィンドウか
  is(window: BrowserWindow): boolean {
    return window === this.#window;
  }

  open() {
    if (this.#window) {
      this.#window.show();
      this.#window.focus();
      return;
    }

    const window = new BrowserWindow({
      title: '設定',
      ...CONTENT_SIZE, useContentSize: true,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // 画面の背景（settings.scss の --bg）と揃えて、表示するまでの白い光りを出さない
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ececec',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/settings.js')
      }
    });
    this.#window = window;
    // Windows でもメニューのショートカット（Ctrl+W で閉じるなど）を使えるよう、メニューは外さずに隠す
    window.setMenuBarVisibility(false);
    // メニューバーの高さを足して開くので、隠した分だけ余る高さを戻す
    window.setContentSize(CONTENT_SIZE.width, CONTENT_SIZE.height);

    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む
    if (devServerUrl) {
      void window.loadURL(`${devServerUrl}/settings.html`);
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/settings.html'));
    }
    window.once('ready-to-show', () => window.show());

    // 設定の画面からほかのページへは移らない（移った先にも preload の API が公開されるため）
    window.webContents.on('will-navigate', (event, url) => {
      if (url !== window.webContents.getURL()) {
        event.preventDefault();
      }
    });
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));

    window.on('closed', () => {
      if (this.#window === window) {
        this.#window = null;
      }
    });
  }

  close() {
    this.#window?.close();
  }

  // 設定が変わったら画面へ知らせる（開いていなければ何もしない）
  notifyChanged() {
    if (this.#window && !this.#window.isDestroyed()) {
      this.#window.webContents.send('settings:changed', this.#handlers.get());
    }
  }
}

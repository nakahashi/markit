import {BrowserWindow, nativeTheme, screen, type IpcMain} from 'electron';
import path from 'path';
import {parseFont} from '../shared/font';
import type {PostFont} from '../shared/types';
import {devServerUrl} from './dev-server';

// フォントを選ぶ画面から頼まれる操作。フォントは PostManager が持つ
export interface FontHandlers {
  get: (post: BrowserWindow) => PostFont;
  set: (post: BrowserWindow, font: PostFont) => void;
}

// 高さは中身（font.tsx の 2 行）に、数 px の余裕を足したもの
const CONTENT_SIZE = {width: 340, height: 130};
// 付箋とのあいだの隙間
const GAP = 8;

// 付箋ごとのフォントを選ぶウィンドウ。開くのは 1 枚だけで、別の付箋で開いたら、その付箋用に開き直す
export default class FontWindow {
  #window: BrowserWindow | null = null;
  // フォントを変える付箋
  #post: BrowserWindow | null = null;
  #handlers: FontHandlers;

  constructor(handlers: FontHandlers) {
    this.#handlers = handlers;
  }

  registerIpc(ipcMain: IpcMain) {
    // このウィンドウ以外（付箋の画面など）からは受け付けない
    const postFor = (sender: Electron.WebContents) =>
      this.#window?.webContents === sender && this.#post && !this.#post.isDestroyed() ? this.#post : null;
    ipcMain.handle('font:get', (e) => {
      const post = postFor(e.sender);
      if (!post) {
        throw new Error('フォントを選ぶウィンドウではないウィンドウからの呼び出しです');
      }
      return this.#handlers.get(post);
    });
    ipcMain.on('font:set', (e, font: unknown) => {
      const post = postFor(e.sender);
      if (post) {
        this.#handlers.set(post, parseFont(font));
      }
    });
  }

  // このウィンドウか
  is(window: BrowserWindow): boolean {
    return window === this.#window;
  }

  open(post: BrowserWindow) {
    if (this.#window && this.#post === post) {
      this.#window.show();
      this.#window.focus();
      return;
    }
    this.close();

    const window = new BrowserWindow({
      title: 'フォント',
      ...CONTENT_SIZE, useContentSize: true,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // 画面の背景（settings.scss の --bg）と揃えて、表示するまでの白い光りを出さない
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ececec',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/font.js')
      }
    });
    this.#window = window;
    this.#post = post;
    // Windows でもメニューのショートカット（Ctrl+W で閉じるなど）を使えるよう、メニューは外さずに隠す
    window.setMenuBarVisibility(false);
    // メニューバーの高さを足して開くので、隠した分だけ余る高さを戻す
    window.setContentSize(CONTENT_SIZE.width, CONTENT_SIZE.height);
    placeBeside(window, post);

    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む
    if (devServerUrl) {
      void window.loadURL(`${devServerUrl}/font.html`);
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/font.html'));
    }
    window.once('ready-to-show', () => window.show());

    // ほかのページへは移らない（移った先にも preload の API が公開されるため）
    window.webContents.on('will-navigate', (event, url) => {
      if (url !== window.webContents.getURL()) {
        event.preventDefault();
      }
    });
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));

    // 付箋が閉じたら、変える相手がいなくなるので閉じる
    const closeWithPost = () => window.close();
    post.once('closed', closeWithPost);
    window.on('closed', () => {
      if (!post.isDestroyed()) {
        post.removeListener('closed', closeWithPost);
      }
      if (this.#window === window) {
        this.#window = null;
        this.#post = null;
      }
    });
  }

  close() {
    this.#window?.close();
  }
}

// 変わっていく付箋が見えるよう、付箋の右に置く。右に収まらなければ左に置き、画面からはみ出さないようにする
function placeBeside(window: BrowserWindow, post: BrowserWindow) {
  const target = post.getBounds();
  const {workArea} = screen.getDisplayMatching(target);
  const {width, height} = window.getBounds();
  const right = target.x + target.width + GAP;
  const x = right + width <= workArea.x + workArea.width ? right : target.x - GAP - width;
  window.setPosition(
    Math.max(workArea.x, x),
    Math.max(workArea.y, Math.min(target.y, workArea.y + workArea.height - height))
  );
}

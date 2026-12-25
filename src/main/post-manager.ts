import {BrowserWindow, type IpcMain, type WebContents} from 'electron';
import {watch} from 'chokidar';
import path from 'path';
import fs from 'fs';
import type {AppStatus, PostInit, PostState} from '../shared/types';

// 開いている付箋1枚ぶんの情報
interface Instance extends PostState {
  path: string;
}

const newInstance = (): Instance => ({path: '', bounds: {}, autoResize: false});

let _windows: BrowserWindow[] = [];
const _instances = new WeakMap<BrowserWindow, Instance>();

export default class PostManager {
  folder = '';
  private all: Record<string, Instance> = {};

  start(status: AppStatus) {
    const all: Record<string, Instance> = {};
    for (const file in status.posts) {
      all[file] = {...newInstance(), ...status.posts[file]};
    }

    this.folder = status.folder;
    this.all = all;
    _ensureTrash(this.folder);

    const opened = _openAll(this);

    // もう存在しない付箋の状態は捨てる
    for (const file in this.all) {
      if (!opened.includes(file)) {
        delete this.all[file];
      }
    }
  }

  changeFolder(folder: string) {
    _closeAll();

    this.folder = folder;
    this.all = {};
    _ensureTrash(this.folder);

    _openAll(this);
  }

  stop(): AppStatus {
    const posts: Record<string, PostState> = {};
    for (const file in this.all) {
      posts[file] = {
        autoResize: this.all[file].autoResize,
        bounds: this.all[file].bounds
      };
    }

    return {folder: this.folder, posts};
  }

  open(fullPath: string) {
    // 自分で作った付箋は add() で開くので、あとから届くフォルダ監視の 'add' では開き直さない
    if (_isOpen(fullPath)) {
      return;
    }

    let width = 200, height = 200;
    const file = path.basename(fullPath);
    let instance = this.all[file];
    let bounds: Partial<Electron.Rectangle> | undefined;

    if (instance && instance.bounds.width && instance.bounds.height) {
      bounds = instance.bounds;
      width = instance.bounds.width;
      height = instance.bounds.height;
    } else {
      instance = newInstance();
      this.all[file] = instance;
    }

    const window = new BrowserWindow({
      width, height, x: bounds?.x, y: bounds?.y,
      frame: false, show: false,
      fullscreen: false, minimizable: true, maximizable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js')
      }
    });

    _windows.push(window);

    instance.path = fullPath;
    _instances.set(window, instance);

    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む
    if (process.env.ELECTRON_RENDERER_URL) {
      void window.loadURL(process.env.ELECTRON_RENDERER_URL);
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/index.html'));
    }
    window.setMenu(null);

    const updateBounds = () => {
      Object.assign(instance.bounds, window.getBounds());
    };
    window.on('resize', updateBounds);
    window.on('move', updateBounds);

    window.webContents.on('before-input-event', (event, input) => {
      const isDevToolsKey = input.type === 'keyDown' && input.shift &&
        (input.meta || input.control) && input.key.toLowerCase() === 'i';
      if (isDevToolsKey) {
        window.webContents.toggleDevTools();
        event.preventDefault();
      }
    });

    // 付箋ファイルの変更を画面へ反映し、削除されたら付箋を閉じる
    const fileWatcher = watch(fullPath);
    fileWatcher.on('change', () => {
      if (!window.isDestroyed()) {
        window.webContents.send('post:content-changed', _readPost(fullPath));
      }
    });
    fileWatcher.on('unlink', () => {
      if (!window.isDestroyed()) {
        window.close();
      }
    });

    window.on('closed', () => {
      void fileWatcher.close();
      _windows = _windows.filter((win) => win !== window);
    });
  }

  add() {
    const fullPath = _getNewFullPath(this.folder);
    fs.writeFileSync(fullPath, '');
    // 空ファイルなので判定や書き込み完了を待たずにすぐ開く
    this.open(fullPath);
  }

  // 付箋の画面(webContents)からのIPCを受け付ける
  registerIpc(ipcMain: IpcMain) {
    ipcMain.handle('post:init', (e): PostInit => {
      const {instance} = _resolve(e.sender);
      return {content: _readPost(instance.path), autoResize: instance.autoResize};
    });
    ipcMain.on('post:save', (e, content: string) => {
      fs.writeFileSync(_resolve(e.sender).instance.path, content);
    });
    ipcMain.on('post:set-auto-resize', (e, autoResize: boolean) => {
      _resolve(e.sender).instance.autoResize = autoResize;
    });
    ipcMain.on('post:grow-height', (e, delta: number) => {
      const {window} = _resolve(e.sender);
      const [width, height] = window.getSize();
      window.setSize(width, height + delta);
    });
    ipcMain.on('post:show', (e) => _resolve(e.sender).window.show());
  }

  remove(webContents: WebContents) {
    const {window, instance} = _resolve(webContents);
    const fullpath = instance.path;
    const trashedFilename = `${path.dirname(fullpath)}/trash/${path.basename(fullpath)}`;
    fs.renameSync(fullpath, trashedFilename);
    window.close();
  }
}

// IPCの送信元から付箋のウィンドウと情報を引く
function _resolve(sender: WebContents) {
  const window = BrowserWindow.fromWebContents(sender);
  const instance = window && _instances.get(window);
  if (!window || !instance) {
    throw new Error('付箋ではないウィンドウからの呼び出しです');
  }
  return {window, instance};
}

// 付箋にするファイルの最大サイズ（これより大きいテキストは付箋として扱いにくいので除外）
const MAX_POST_SIZE = 1024 * 1024;

const _utf8 = new TextDecoder('utf-8', {fatal: true});

// 付箋にできるファイルか。隠しファイル・大きすぎるファイル・UTF-8 のテキストでないものは除外する
export function isPostFile(fullPath: string): boolean {
  if (path.basename(fullPath).startsWith('.')) {
    return false;
  }

  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size > MAX_POST_SIZE) {
      return false;
    }
    // 空ファイル（新規作成した付箋）はテキストとして扱う
    if (stat.size === 0) {
      return true;
    }

    const bytes = fs.readFileSync(fullPath);
    // NUL を含むものはバイナリとみなす（UTF-16 のテキストもここで外れる）
    if (bytes.includes(0)) {
      return false;
    }
    _utf8.decode(bytes);
    return true;
  } catch {
    // 読めない、または UTF-8 として不正
    return false;
  }
}

// フォルダ直下の付箋にできるファイルを全部開き、開いたファイル名を返す
function _openAll(post: PostManager): string[] {
  const files = fs.readdirSync(post.folder)
    .filter((file) => isPostFile(path.join(post.folder, file)));
  files.forEach((file) => post.open(path.join(post.folder, file)));
  return files;
}

function _isOpen(fullPath: string): boolean {
  return _windows.some((window) => _instances.get(window)?.path === fullPath);
}

// 付箋フォルダと trash がなければ作る
function _ensureTrash(folder: string) {
  fs.mkdirSync(path.join(folder, 'trash'), {recursive: true});
}

function _readPost(fullPath: string): string {
  try {
    return fs.readFileSync(fullPath, 'utf8');
  } catch {
    return '';
  }
}

function _closeAll() {
  // close() は非同期で、_windows からの除去は 'closed' イベントで行われる
  [..._windows].forEach((window) => window.close());
}

function _getNewFullPath(folder: string): string {
  const files = fs.readdirSync(folder);

  for (let i = 0; i < 100; i++) {
    const candidate = `post_${String(i).padStart(3, '0')}.txt`;
    if (!files.includes(candidate)) {
      return path.join(folder, candidate);
    }
  }

  throw new Error('付箋の数が上限(100)に達しました');
}

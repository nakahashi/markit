import {BrowserWindow, type IpcMain, type WebContents} from 'electron';
import {watch} from 'chokidar';
import path from 'path';
import fs from 'fs';
import type {AppStatus, PostInit, PostState} from '../shared/types';

// 開いている付箋1枚ぶんの情報
interface Instance extends PostState {
  path: string;
  // 入力したがまだ保存していない内容（フォーカスを外したときに保存する）
  draft?: string;
}

const newInstance = (): Instance => ({path: '', bounds: {}, autoResize: false});

let _windows: BrowserWindow[] = [];
const _instances = new WeakMap<BrowserWindow, Instance>();

export default class PostManager {
  folder = '';
  // 表示待ちの付箋の数が変わったときに呼ばれる
  onWaitingChange: () => void = () => {};
  private all: Record<string, Instance> = {};
  private _maxPosts = 0;
  // 上限を超えたため開いていない付箋ファイル（フルパス）
  private _waiting: string[] = [];
  private _stopped = false;

  start(status: AppStatus) {
    const all: Record<string, Instance> = {};
    for (const file in status.posts) {
      all[file] = {...newInstance(), ...status.posts[file]};
    }

    this.folder = status.folder;
    this._maxPosts = status.maxPosts;
    this.all = all;
    _ensureTrash(this.folder);

    const files = _openAll(this);

    // もう存在しない付箋の状態は捨てる（表示待ちのものは残す）
    for (const file in this.all) {
      if (!files.includes(file)) {
        delete this.all[file];
      }
    }
  }

  changeFolder(folder: string) {
    this._waiting = [];
    // メニューを操作してもフォーカスは外れないことがあるので、閉じる前に保存しておく
    _saveDrafts();
    _closeAll();

    this.folder = folder;
    this.all = {};
    _ensureTrash(this.folder);

    _openAll(this);
    this.onWaitingChange();
  }

  stop(): AppStatus {
    // 終了時にウィンドウが閉じても、表示待ちの付箋を開かないようにする
    this._stopped = true;
    // フォーカスを外さずに終了したときの編集を失わないよう、未保存の内容を書き込む
    _saveDrafts();

    const posts: Record<string, PostState> = {};
    for (const file in this.all) {
      posts[file] = {
        autoResize: this.all[file].autoResize,
        bounds: this.all[file].bounds
      };
    }

    return {folder: this.folder, maxPosts: this._maxPosts, posts};
  }

  // 表示している付箋が上限に達しているか
  get isFull(): boolean {
    return _windows.length >= this._maxPosts;
  }

  get maxPosts(): number {
    return this._maxPosts;
  }

  // 上限を超えたため表示を待っている付箋の数
  get waitingCount(): number {
    return this._waiting.length;
  }

  // 付箋として開く。上限に達しているときは表示待ちにし、空きが出たら開く
  open(fullPath: string) {
    // 自分で作った付箋は add() で開くので、あとから届くフォルダ監視の 'add' では開き直さない
    if (_isOpen(fullPath) || this._waiting.includes(fullPath)) {
      return;
    }
    if (this.isFull) {
      this._waiting.push(fullPath);
      this.onWaitingChange();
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
      const content = _readPost(fullPath);
      // 読めなかったとき（保存の途中で一瞬消えたときなど）は、表示を消さないよう送らない
      if (content !== null && !window.isDestroyed()) {
        // 画面の内容がファイルの内容で置き換わるので、未保存の内容は捨てる
        delete instance.draft;
        window.webContents.send('post:content-changed', content);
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
      this._openWaiting();
    });
  }

  // 新しい付箋を作って開く。上限に達しているときは作らずに false を返す
  add(): boolean {
    if (this.isFull) {
      return false;
    }
    const fullPath = _getNewFullPath(this.folder);
    fs.writeFileSync(fullPath, '');
    // 空ファイルなので判定や書き込み完了を待たずにすぐ開く
    this.open(fullPath);
    return true;
  }

  // 空きがあれば、表示待ちの付箋を更新日時の新しい順に開く。待っている間に消えたものは飛ばす
  private _openWaiting() {
    if (this._stopped || this._waiting.length === 0) {
      return;
    }
    // 待っている間に外で書き換えられることもあるので、開く時点の更新日時で並べる
    this._waiting = _newestFirst(this._waiting);
    while (!this.isFull && this._waiting.length > 0) {
      const fullPath = this._waiting.shift()!;
      if (path.dirname(fullPath) === this.folder && isPostFile(fullPath)) {
        this.open(fullPath);
      }
    }
    this.onWaitingChange();
  }

  // 付箋の画面(webContents)からのIPCを受け付ける
  registerIpc(ipcMain: IpcMain) {
    ipcMain.handle('post:init', (e): PostInit => {
      const {instance} = _resolve(e.sender);
      // 読めなかったときは空の付箋として表示する
      return {content: _readPost(instance.path) ?? '', autoResize: instance.autoResize};
    });
    // フォーカスを外すたびに届くので、中身が変わったときだけ書き込む（更新日時を変えないため）
    ipcMain.on('post:save', (e, content: string) => {
      const {instance} = _resolve(e.sender);
      delete instance.draft;
      _savePost(instance.path, content);
    });
    // 入力のたびに届く。ファイルには書かず、終了時などに保存するため覚えておくだけ
    ipcMain.on('post:draft', (e, content: string) => {
      _resolve(e.sender).instance.draft = content;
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

// フォルダ直下の付箋にできるファイルを更新日時の新しい順に開き（上限を超えた分は表示待ち）、そのファイル名を返す
function _openAll(post: PostManager): string[] {
  const fullPaths = fs.readdirSync(post.folder)
    .map((file) => path.join(post.folder, file))
    .filter((fullPath) => isPostFile(fullPath));
  const sorted = _newestFirst(fullPaths);
  sorted.forEach((fullPath) => post.open(fullPath));
  return sorted.map((fullPath) => path.basename(fullPath));
}

// 更新日時の新しい順に並べる。日時が同じなら名前順
function _newestFirst(fullPaths: string[]): string[] {
  const mtimes = new Map(fullPaths.map((fullPath) => [fullPath, _mtime(fullPath)]));
  return fullPaths.toSorted((a, b) =>
    (mtimes.get(b) ?? 0) - (mtimes.get(a) ?? 0) || a.localeCompare(b));
}

function _mtime(fullPath: string): number {
  try {
    return fs.statSync(fullPath).mtimeMs;
  } catch {
    return 0;
  }
}

function _isOpen(fullPath: string): boolean {
  return _windows.some((window) => _instances.get(window)?.path === fullPath);
}

// 付箋フォルダと trash がなければ作る
function _ensureTrash(folder: string) {
  fs.mkdirSync(path.join(folder, 'trash'), {recursive: true});
}

// 付箋ファイルの中身を読む。読めなかったときは null（空ファイルの '' と区別するため）
function _readPost(fullPath: string): string | null {
  try {
    return fs.readFileSync(fullPath, 'utf8');
  } catch {
    return null;
  }
}

// 中身が変わったときだけ書き込む（更新日時を変えないため）。
// ファイルがなくなっていたら（外で削除・移動されたなど）作り直さない
function _savePost(fullPath: string, content: string) {
  const current = _readPost(fullPath);
  if (current !== null && current !== content) {
    fs.writeFileSync(fullPath, content);
  }
}

// 開いている付箋の未保存の内容をファイルに書き込む
function _saveDrafts() {
  for (const window of _windows) {
    const instance = _instances.get(window);
    if (instance?.draft !== undefined) {
      _savePost(instance.path, instance.draft);
      delete instance.draft;
    }
  }
}

function _closeAll() {
  // close() は非同期で 'closed' イベントは後から届くので、先に一覧から外しておく。
  // そうしないと、続けて開く新しいフォルダの付箋が上限の判定で表示待ちになってしまう
  const windows = _windows;
  _windows = [];
  windows.forEach((window) => window.close());
}

// post_0.txt, post_1.txt … のうち、空いている最小の番号のファイル名を返す（番号に上限はない）
function _getNewFullPath(folder: string): string {
  const files = new Set(fs.readdirSync(folder));

  for (let i = 0; ; i++) {
    const candidate = `post_${i}.txt`;
    if (!files.has(candidate)) {
      return path.join(folder, candidate);
    }
  }
}

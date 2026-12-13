import electron from 'electron';
import {watch} from 'chokidar';
import sprintfjs from 'sprintf-js';
import path from 'path';
import fs from 'fs';

const BrowserWindow = electron.BrowserWindow;
const sprintf = sprintfjs.sprintf;

// const PostsFolder = path.resolve(path.join(__dirname, './posts'));
// const PostsFolder = 'file://' + __dirname + "../posts";
const PostsFolder = '~/work/markit/posts';
const DEFAULT_FOLDER = PostsFolder;

var _windows = [];

class _Instance {
  constructor() {
    this.path = '';
    this.bounds = {};
    this.autoResize = false;
  }
}

export default class PostManager {
  constructor() {
    this.folder = '';
  }

  start(status) {
    const all = {};
    for (let file in status.posts) {
      all[file] = Object.assign(new _Instance(), status.posts[file]);
    }

    this.folder = status.folder;
    this.all = all;

    _openAll(this);

    for (let file in this.all) {
      if (file in _windows) {
        delete this.all[file];
      }
    }
  }

  changeFolder(path) {
    _closeAll(this);

    this.folder = path;
    this.all = {};

    _openAll(this);
  }

  stop() {
    const posts = {};
    for (let file in this.all) {
      posts[file] = {
        autoResize: this.all[file].autoResize,
        bounds: this.all[file].bounds
      };
    }

    return { folder: this.folder, posts };
  }

  open(fullPath) {
    let width = 200, height = 200;
    const file = path.basename(fullPath);
    let instance = this.all[file];
    let bounds;

    if (instance && instance.bounds) {
      bounds = instance.bounds;
      width = bounds.width;
      height = bounds.height;
    } else {
      instance = new _Instance();
      this.all[file] = instance;
    }

    let options = {
      width, height, frame: false, show: false,
      fullscreen: false, minimizable: true, maximizable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js')
      }
    };

    if (bounds) {
      Object.assign(options, {x: bounds.x, y: bounds.y});
    }

    const window = new BrowserWindow(options);

    _windows.push(window);

    instance.path = fullPath;

    window.instance = instance;
    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む
    if (process.env.ELECTRON_RENDERER_URL) {
      window.loadURL(process.env.ELECTRON_RENDERER_URL);
    } else {
      window.loadFile(path.join(__dirname, '../renderer/index.html'));
    }
    window.setMenu(null);

    const updateBounds = () => {
      Object.assign(window.instance.bounds, window.getBounds());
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

    // BrouserWindowインスタンスへの参照を破棄しているだけ。
    // アプリ終了後に参照残りに関連するっぽいエラーが出るが、原因不明。
    // 破棄に関してはこれだけやれば十分なはずだが…
    window.on('closed', () => {
      fileWatcher.close();
      for(var i = 0; i < _windows.length; i++) {
        if (_windows[i] === window) {
          _windows[i] = null;
          delete _windows[i];
        }
      }
      _windows = _windows.filter((win) => {
        return (win !== null);
      });
    });
  }

  add() {
    const fullPath = _getNewFullPath(this.folder);
    fs.writeFileSync(fullPath, "");
  }

  // 付箋の画面(webContents)からのIPCを受け付ける
  registerIpc(ipcMain) {
    const windowOf = (e) => BrowserWindow.fromWebContents(e.sender);

    ipcMain.handle('post:init', (e) => {
      const instance = windowOf(e).instance;
      return {content: _readPost(instance.path), autoResize: instance.autoResize};
    });
    ipcMain.on('post:save', (e, content) => {
      fs.writeFileSync(windowOf(e).instance.path, content);
    });
    ipcMain.on('post:set-auto-resize', (e, autoResize) => {
      windowOf(e).instance.autoResize = autoResize;
    });
    ipcMain.on('post:grow-height', (e, delta) => {
      const window = windowOf(e);
      const [width, height] = window.getSize();
      window.setSize(width, height + delta);
    });
    ipcMain.on('post:show', (e) => windowOf(e).show());
  }

  remove(webContents) {
    const window = BrowserWindow.fromWebContents(webContents);
    const fullpath = window.instance.path;
    const trashedFilename = `${path.dirname(fullpath)}/trash/${path.basename(fullpath)}`;
    fs.renameSync(fullpath, trashedFilename);
    window.close();
  }
}

function _openAll(post) {
  const files = fs.readdirSync(post.folder);
  if (!files) { throw new Error(); }

  const fullpath = (file) => `${post.folder}/${file}`;
  files.filter((file) => {
    return fs.statSync(fullpath(file)).isFile();
  }).forEach((file) => {
    post.open(fullpath(file));
  });
}

function _readPost(fullPath) {
  try {
    return fs.readFileSync(fullPath, 'utf8');
  } catch (e) {
    return '';
  }
}

function _closeAll(post) {
  // close() は非同期で、_windows からの除去は 'closed' イベントで行われる
  [..._windows].forEach((window) => window.close());
}

function _getNewFullPath(folder) {
  const files = fs.readdirSync(folder);
  if (!files) { throw new Error(); }

  let candidate, result = null;
  for (let i = 0; i < 100; i++) {
    candidate = sprintf('post_%03d.txt', i);

    if (!files.includes(candidate)) {
      result = `${folder}/${candidate}`;
      break;
    }
  }

  if (!result) { throw new Error(); }

  return result;
}

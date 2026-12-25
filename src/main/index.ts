import {app, dialog, ipcMain, Menu, shell, Tray, type MenuItemConstructorOptions} from 'electron';
import {watch, type FSWatcher} from 'chokidar';
import fs from 'fs';
import path from 'path';

import PostManager, {isPostFile} from './post-manager';
import type {AppStatus} from '../shared/types';

// npm run dev（electron-vite dev）のときは本物の posts / status.json に触れないよう dev-data/ 以下を使う
const _isDev = Boolean(process.env.ELECTRON_RENDERER_URL);
// __dirname は out/main
const _dataRoot = path.resolve(__dirname, _isDev ? '../../dev-data' : '../..');
if (_isDev) {
  app.setPath('userData', path.join(_dataRoot, 'user-data'));
}

const STATUS_FILE = path.join(app.getPath('userData'), './status.json');

const _postManager = new PostManager();
_postManager.registerIpc(ipcMain);
let _watcher: FSWatcher | null = null;

app.on('ready', () => {
  let saved: Partial<AppStatus>;
  try {
    const content = fs.readFileSync(STATUS_FILE, 'utf8');
    saved = content ? JSON.parse(content) : {};
  } catch {
    saved = {};
  }

  const status: AppStatus = {
    posts: saved.posts ?? {},
    folder: _isDirectory(saved.folder) ? saved.folder : _defaultFolder()
  };

  _postManager.start(status);

  if (process.platform === 'darwin') {
    _createMenu();
  } else {
    _createTrayMenu();
  }

  _watchFolder();
});

app.on('before-quit', () => {
  const status = _postManager.stop();
  fs.writeFileSync(STATUS_FILE, JSON.stringify(status, null, '  '));
});

app.on('window-all-closed', () => {});

// パッケージ化したアプリではバンドル（app.asar）内に書き込めないので、書類フォルダの下に置く
function _defaultFolder() {
  if (app.isPackaged) {
    return path.join(app.getPath('documents'), 'markit');
  }
  return path.join(_dataRoot, 'posts');
}

function _isDirectory(folder: unknown): folder is string {
  try {
    return typeof folder === 'string' && fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

ipcMain.on('add-post', () => _postManager.add());

ipcMain.on('remove-post', (e) => _postManager.remove(e.sender));

// 付箋フォルダ直下に増えたファイルを付箋として開く（trash 配下は対象外）
// 書き込み途中の中身で判定しないよう、書き込みが落ち着いてから 'add' を受け取る
function _watchFolder() {
  _watcher = watch(_postManager.folder, {
    ignoreInitial: true,
    depth: 0,
    awaitWriteFinish: {stabilityThreshold: 300, pollInterval: 100}
  });
  _watcher.on('add', (fullPath) => {
    if (isPostFile(fullPath)) {
      _postManager.open(fullPath);
    }
  });
}

async function _selectFolder() {
  const {canceled, filePaths} = await dialog.showOpenDialog({
    title: '付箋フォルダを選択してください。',
    properties: ['openDirectory', 'createDirectory']
  });
  if (!canceled && filePaths[0]) {
    await _watcher?.close();

    _postManager.changeFolder(filePaths[0]);
    _watchFolder();
  }
}

function _createMenu() {
  const menuTemplate: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { label: '付箋フォルダ指定...', click: () => void _selectFolder() },
        { label: '付箋フォルダを開く', click: () => void shell.openPath(_postManager.folder) },
        { label: '終了', accelerator: 'Cmd+Q', click: () => app.quit() }
      ]
    },
    {
      label: 'ファイル',
      submenu: [
        { label: '新しい付箋', accelerator: 'Cmd+N', click: () => _postManager.add() }
      ]
    },
    {
      label: "編集",
      submenu: [
        {
          label: "コピー",
          accelerator: "CmdOrCtrl+C",
          role: "copy"
        },
        {
          label: "ペースト",
          accelerator: "CmdOrCtrl+V",
          role: "paste"
        },
        {
          label: "カット",
          accelerator: "CmdOrCtrl+X",
          role: "cut"
        },
        {
          label: "すべて選択",
          accelerator: "CmdOrCtrl+A",
          role: "selectAll",
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);
}

function _createTrayMenu() {
  const menuTemplate: MenuItemConstructorOptions[] = [
    { label: '新しい付箋', click: () => _postManager.add() },
    { label: '付箋フォルダ指定...', click: () => void _selectFolder() },
    { label: '付箋フォルダを開く', click: () => void shell.openPath(_postManager.folder) },
    { label: '終了', click: () => app.quit() }
  ];

  const menu = Menu.buildFromTemplate(menuTemplate);
  const trayIcon = new Tray(path.join(__dirname, '../../icons/tag-32.png'));
  trayIcon.setContextMenu(menu);
  trayIcon.setToolTip(app.name);
}

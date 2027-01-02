import {app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents} from 'electron';
import {watch, type FSWatcher} from 'chokidar';
import fs from 'fs';
import path from 'path';

import {devServerUrl} from './dev-server';
import PostManager, {type NewPostExtension} from './post-manager';
import {handlePostImage, registerPostImageScheme} from './post-image';
import MenuWindow from './menu-window';
import FontWindow from './font-window';
import SettingsWindow from './settings-window';
import Updater from './updater';
import {parseTask, taskArgument, TASKS, type Task} from './task';
import {parseFont} from '../shared/font';
import {DEFAULT_POST_COLOR, isPostColor, POST_COLORS, type AppStatus} from '../shared/types';

// npm run dev（electron-vite dev）のときは本物の posts / status.json に触れないよう dev-data/ 以下を使う
const isDev = Boolean(devServerUrl);
// __dirname は out/main
const dataRoot = path.resolve(__dirname, isDev ? '../../dev-data' : '../..');
if (isDev) {
  app.setPath('userData', path.join(dataRoot, 'user-data'));
}

const STATUS_FILE = path.join(app.getPath('userData'), './status.json');
const DEFAULT_MAX_POSTS = 30;
const WEBSITE_URL = 'https://nakahashi.github.io/markit/';

// 配布版では、ほかのプログラムがデバッグ機能で画面を操作し、付箋を読み書きできないようにする。
// Electron がポートを開くのは ready の直前なので、ここで外せば間に合う。Fuses には止める設定がない
if (app.isPackaged) {
  app.commandLine.removeSwitch('remote-debugging-port');
  app.commandLine.removeSwitch('remote-debugging-pipe');
}

// 2 つ動くと同じ付箋と状態ファイルを取り合うので、すでに動いていれば、そちらの付箋を前に出してこちらは終える。
// macOS では OS が 1 つしか起動しないので要らない。quit() では終了時に空の状態を書き込んでしまうので、exit() を使う
if (process.platform !== 'darwin' && !app.requestSingleInstanceLock()) {
  app.exit();
}
// タスクバーの右クリックメニューから選んだ操作で起動したか。動いていないときの「終了」は、何も開かず保存もせずに終える
const startupTask = process.platform === 'darwin' ? null : parseTask(process.argv);
if (startupTask === 'quit') {
  app.exit();
}
app.on('second-instance', (_event, argv) => {
  const task = parseTask(argv);
  if (task) {
    // メニューのウィンドウが前に出ていても、操作の邪魔にならないようそのままにする
    runTask(task);
    return;
  }
  postManager.showAll();
  // 付箋がないと何も起きないように見えるので、かわりにメニューのウィンドウを前に出す
  if (process.platform === 'win32' && postManager.openCount === 0) {
    menuWindow.prepare(true);
  }
});

// トレイのメニューの同じ項目と同じ動きをする
function runTask(task: Task) {
  switch (task) {
    case 'new-post':
      addPost('md');
      break;
    case 'settings':
      settingsWindow.open();
      break;
    case 'quit':
      app.quit();
      break;
  }
}

registerPostImageScheme();

const postManager = new PostManager();
postManager.registerIpc(ipcMain);
const settingsWindow = new SettingsWindow({
  get: () => ({
    folder: postManager.folder,
    confirmPermanentDelete: postManager.confirmPermanentDelete,
    newPostColor: postManager.newPostColor,
    newPostFont: postManager.newPostFont
  }),
  selectFolder,
  openFolder: () => void shell.openPath(postManager.folder),
  setConfirmPermanentDelete: (confirm) => {
    postManager.confirmPermanentDelete = confirm;
  },
  setNewPostColor: (color) => {
    postManager.newPostColor = color;
  },
  setNewPostFont: (font) => {
    postManager.newPostFont = font;
  },
  cleanUnusedImages: (parent) => postManager.cleanUnusedImages(parent ?? undefined)
});
settingsWindow.registerIpc(ipcMain);
// 右クリックメニューの「フォント...」で、その付箋のフォントを選ぶウィンドウ
const fontWindow = new FontWindow({
  get: (window) => postManager.font(window),
  set: (window, font) => postManager.setFont(window, font)
});
fontWindow.registerIpc(ipcMain);
// Windows で付箋が 1 枚もないときも、タスクバーに残ってメニューを選べるようにするウィンドウ
const menuWindow = new MenuWindow({
  newPost: () => addPost('md'),
  showRestoreMenu: (window) => Menu.buildFromTemplate(restoreMenu().submenu as MenuItemConstructorOptions[]).popup({window}),
  openSettings: () => settingsWindow.open(),
  quit: () => app.quit()
});
menuWindow.registerIpc(ipcMain);
const updater = new Updater();
let watcher: FSWatcher | null = null;
// ガベージコレクションで消えないよう参照を持っておく
let tray: Tray | null = null;

app.on('ready', () => {
  // 状態ファイルは終了時に必ず書くので、なければ初めての起動とみなす
  const firstRun = !fs.existsSync(STATUS_FILE);
  let saved: Partial<AppStatus>;
  try {
    const content = fs.readFileSync(STATUS_FILE, 'utf8');
    saved = content ? JSON.parse(content) : {};
  } catch {
    saved = {};
  }

  // posts のキーはファイル名だけなので、保存したフォルダを使えないときは別のフォルダの付箋に当てはめないよう捨てる
  const savedFolder = isDirectory(saved.folder) ? saved.folder : null;
  const status: AppStatus = {
    posts: savedFolder ? saved.posts ?? {} : {},
    folder: savedFolder ?? defaultFolder(),
    maxPosts: isPositiveInteger(saved.maxPosts) ? saved.maxPosts : DEFAULT_MAX_POSTS,
    confirmPermanentDelete: saved.confirmPermanentDelete !== false,
    archiveNoticeShown: saved.archiveNoticeShown === true,
    newPostColor: isPostColor(saved.newPostColor) ? saved.newPostColor : DEFAULT_POST_COLOR,
    newPostFont: parseFont(saved.newPostFont)
  };

  postManager.onWaitingChange = updateMenu;
  postManager.onUnopenableChange = updateMenuSoon;
  postManager.onArchiveChange = updateMenu;
  postManager.onSettingsChange = saveStatus;
  postManager.onContextMenu = showPostMenu;
  updater.onStateChange = updateMenu;
  handlePostImage(() => postManager.folder);
  limitPermissions();
  postManager.start(status, firstRun);
  if (process.platform === 'win32') {
    // 付箋が 0 枚で起動したときは、起動したことが分かるよう表示する
    if (postManager.openCount === 0) {
      menuWindow.prepare(true);
    }
    // 付箋が開いたらメニューのウィンドウを消し、最後の付箋がなくなったら、最小化した状態で用意する。
    // start() の中で呼ばれて、起動時の表示より先に最小化で用意されないよう、start() のあとに設定する
    postManager.onOpenCountChange = () => {
      if (postManager.openCount > 0) {
        menuWindow.dismiss();
      } else {
        menuWindow.prepare(false);
      }
    };
  }

  if (process.platform !== 'darwin') {
    tray = new Tray(path.join(__dirname, '../../icons/tray.png'));
    tray.setToolTip(app.name);
    tray.on('click', () => postManager.showAll());
  }
  updateMenu();

  watchFolder();

  // dev では execPath が electron 本体になり、選んでも markit が起動しないので、配布版だけに出す
  if (process.platform === 'win32' && app.isPackaged) {
    app.setUserTasks(TASKS.map(({task, title, description}) => ({
      program: process.execPath,
      arguments: taskArgument(task),
      iconPath: process.execPath,
      iconIndex: 0,
      title,
      description
    })));
  }
  if (process.platform === 'win32') {
    void updater.finish();
  }
  // ピン留めから動いていないときに選んだ操作は、起動してから行う（macOS では引数を見ない）
  if (process.platform !== 'darwin' && startupTask) {
    runTask(startupTask);
  }
});

app.on('before-quit', () => {
  postManager.stop();
  saveStatus();
});

app.on('window-all-closed', () => {});

// カメラ・位置情報・通知・クリップボードの読み取りなど、画面からの権限の要求を断る。
// markit では使わず、何もしないと Electron がすべて許可するため。メニューやキー操作のコピーとペーストには影響しない。
// フォントの一覧だけは、フォントを選べる画面（設定と、付箋のフォントを選ぶ画面）に許可する
function limitPermissions() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => callback(isAllowed(webContents, permission)));
  session.defaultSession.setPermissionCheckHandler(isAllowed);
}

function isAllowed(webContents: WebContents | null, permission: string): boolean {
  const window = webContents && BrowserWindow.fromWebContents(webContents);
  return permission === 'local-fonts' && window !== null && (settingsWindow.is(window) || fontWindow.is(window));
}

// 設定や付箋の色を変えたときと、終了時に書き込む
function saveStatus() {
  fs.writeFileSync(STATUS_FILE, JSON.stringify(postManager.status, null, '  '));
}

// パッケージ化したアプリではバンドル（app.asar）内に書き込めないので、書類フォルダの下に置く
function defaultFolder() {
  if (app.isPackaged) {
    return path.join(app.getPath('documents'), 'markit');
  }
  return path.join(dataRoot, 'posts');
}

function isDirectory(folder: unknown): folder is string {
  try {
    return typeof folder === 'string' && fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

ipcMain.on('add-post', () => addPost());

// 新しい付箋を作る（既定は Markdown）。表示の上限に達していて作れないときは、その旨をダイアログで伝える
function addPost(extension: NewPostExtension = 'md') {
  if (!postManager.add(extension)) {
    showFullMessage('新しい付箋を作れます');
  }
}

// アーカイブした付箋を戻す。表示の上限に達していて戻せないときは、その旨をダイアログで伝える
function restorePost(fullPath: string) {
  if (!postManager.restore(fullPath)) {
    showFullMessage('アーカイブから戻せます');
  }
}

function showFullMessage(result: string) {
  void dialog.showMessageBox({
    type: 'info',
    message: `表示できる付箋は ${postManager.maxPosts} 枚までです。`,
    detail: `使い終わった付箋をアーカイブすると、${result}。`
  });
}

// 「markit について」。バージョンを見せ、ボタンで紹介ページを開けるようにする
async function showAbout() {
  const {response} = await dialog.showMessageBox({
    type: 'info',
    message: app.name,
    detail: `バージョン ${app.getVersion()}\n${WEBSITE_URL}`,
    buttons: ['OK', 'Web サイトを開く'],
    defaultId: 0,
    cancelId: 0
  });
  if (response === 1) {
    await shell.openExternal(WEBSITE_URL);
  }
}

// 「更新を確認...」。確認やダウンロードのあいだは、何をしているかを出して押せなくする
function updateMenuItem(): MenuItemConstructorOptions {
  switch (updater.state) {
    case 'checking':
      return { label: '更新を確認しています...', enabled: false };
    case 'downloading':
      return { label: '更新をダウンロードしています...', enabled: false };
    case 'idle':
      return { label: '更新を確認...', icon: menuIcon('arrow.triangle.2.circlepath'), click: () => void updater.check() };
  }
}

// メニューの項目の左に出すアイコン。macOS 標準のアイコン（SF Symbols）の名前で指定する。Windows にはないので付けない
const menuIcon = (symbol: string) => process.platform === 'darwin' ? nativeImage.createMenuSymbol(symbol) : undefined;

// 付箋フォルダにあるのに開いていないファイルがあるときだけ、その数をメニューに出す。
// 表示待ちの付箋は押しても何もせず、開けないファイルは押すと名前と理由を見せる
function unopenedMenuItems(): MenuItemConstructorOptions[] {
  const {waitingCount, unopenableCount} = postManager;
  const items: MenuItemConstructorOptions[] = [];
  if (waitingCount > 0) {
    items.push({ label: `表示待ちの付箋: ${waitingCount} 枚`, enabled: false });
  }
  if (unopenableCount > 0) {
    items.push({ label: `開けないファイル: ${unopenableCount} 件...`, icon: menuIcon('exclamationmark.triangle'), click: () => void postManager.showUnopenable() });
  }
  return items.length > 0 ? [...items, { type: 'separator' }] : [];
}

// 「アーカイブから戻す」に出す件数と、項目に出す内容の文字数
const MAX_RESTORE_ITEMS = 10;
const MAX_TITLE_LENGTH = 20;

function restoreMenu(): MenuItemConstructorOptions {
  const items = postManager.recentArchives(MAX_RESTORE_ITEMS).map(({path: fullPath, title, archivedAt}) => ({
    // & はメニューでは次の文字をアクセスキーにする記号なので、重ねて文字として出す
    label: `${truncate(title, MAX_TITLE_LENGTH).replaceAll('&', '&&')} — ${formatArchivedAt(archivedAt)}`,
    click: () => restorePost(fullPath)
  }));
  return {
    label: 'アーカイブから戻す',
    icon: menuIcon('tray.and.arrow.up'),
    submenu: [
      ...(items.length > 0 ? items : [{ label: 'アーカイブはありません', enabled: false }]),
      { type: 'separator' },
      { label: 'アーカイブを開く', icon: menuIcon('archivebox'), click: () => void postManager.openArchive() }
    ]
  };
}

function truncate(text: string, max: number): string {
  // 絵文字などを途中で切らないよう、文字の単位で数える
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : text;
}

// 12/27 10:30 の形にする。今年でなければ年も付ける
function formatArchivedAt(date: Date): string {
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}/`;
  return `${year}${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// メニューを作り直す。Windows ではトレイメニューも作り直す。
// Windows のアプリケーションメニューは画面には出ないが、ショートカットを使えるようにするために作る
function updateMenu() {
  createMenu();
  if (process.platform !== 'darwin') {
    createTrayMenu();
  }
}

// ヘッダーのアーカイブのボタン
ipcMain.on('archive-post', (e) => postManager.archive(e.sender));

// フォーカスのある付箋に対して action を行う。付箋にフォーカスがなければ何もしない
function withFocusedPost(action: (webContents: WebContents) => void | Promise<void>) {
  const window = BrowserWindow.getFocusedWindow();
  if (window && postManager.isPost(window)) {
    void action(window.webContents);
  }
}

// 付箋を片付けるショートカット
const ARCHIVE_KEY = 'CmdOrCtrl+W';
const DELETE_KEY = 'Shift+CmdOrCtrl+D';

// 付箋を右クリックしたときのメニュー。右クリックした付箋を対象にする
function showPostMenu(window: BrowserWindow, {isEditable, editFlags, selectionText}: ContextMenuParams) {
  const run = (action: (webContents: WebContents) => void | Promise<void>) => () => {
    // メニューを出しているあいだに、外でファイルが消されて付箋が閉じていることがある
    if (!window.isDestroyed()) {
      void action(window.webContents);
    }
  };
  const editItems: MenuItemConstructorOptions[] = [];
  if (isEditable) {
    editItems.push(
      { label: 'カット', icon: menuIcon('scissors'), role: 'cut', enabled: editFlags.canCut },
      { label: 'コピー', icon: menuIcon('doc.on.doc'), role: 'copy', enabled: editFlags.canCopy },
      { label: 'ペースト', icon: menuIcon('doc.on.clipboard'), role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' }
    );
    // 入力欄が見えているのは編集中だけなので、プレビュー中には出ない
    if (postManager.canPreview(window.webContents)) {
      editItems.push(
        { label: 'プレビューモード', icon: menuIcon('eye'), accelerator: 'Esc', click: run((w) => postManager.showPreview(w)) },
        { type: 'separator' }
      );
    }
  } else if (selectionText) {
    editItems.push({ label: 'コピー', icon: menuIcon('doc.on.doc'), role: 'copy' }, { type: 'separator' });
  }

  const currentColor = postManager.colorOf(window.webContents);
  const colorItems = POST_COLORS.map(({value, label}): MenuItemConstructorOptions => ({
    // radio にすると Windows では点になるので、どの OS でもチェックになる checkbox にする
    label, type: 'checkbox', checked: value === currentColor, click: run((w) => postManager.setColor(w, value))
  }));

  Menu.buildFromTemplate([
    ...editItems,
    { label: '付箋の色', icon: menuIcon('paintpalette'), submenu: colorItems },
    { label: 'フォント...', icon: menuIcon('textformat'), click: run(() => fontWindow.open(window)) },
    { type: 'separator' },
    { label: 'アーカイブ', icon: menuIcon('archivebox'), accelerator: ARCHIVE_KEY, click: run((w) => postManager.archive(w)) },
    { type: 'separator' },
    { label: '完全に削除...', icon: menuIcon('trash'), accelerator: DELETE_KEY, click: run(deletePermanently) }
  ]).popup({window});
}

// 付箋フォルダ直下に増えたファイルや、直して開けるようになったファイルを付箋として開く（サブフォルダ配下は対象外）。
// アーカイブフォルダの中が外で変わったときは、「アーカイブから戻す」を合わせる。
// アーカイブフォルダはまだないこともあり、単独では監視しにくいので、付箋フォルダと一緒に監視する。
// 書き込み途中の中身で判定しないよう、書き込みが落ち着いてから 'add' と 'change' を受け取る
function watchFolder() {
  const {folder, archiveFolder} = postManager;
  watcher = watch(folder, {
    ignoreInitial: true,
    depth: 1,
    // chokidar 6 は区切りを '/' に揃えたパスを渡す。Windows では folder と区切りが違うので、path.normalize で '\' に戻して比べる
    ignored: (fullPath) => {
      const normalized = path.normalize(fullPath);
      return normalized !== folder && ![folder, archiveFolder].includes(path.dirname(normalized));
    },
    awaitWriteFinish: {stabilityThreshold: 300, pollInterval: 100}
  });
  watcher.on('all', (event, fullPath) => {
    if (path.dirname(fullPath) === folder && (event === 'add' || event === 'change' || event === 'unlink')) {
      postManager.refresh(fullPath);
    }
    if (path.dirname(fullPath) === archiveFolder) {
      updateMenuSoon();
    }
  });
  // 書き込みが落ち着く前に消えたファイルは、'add' も 'unlink' も届かない。その前にメニューに載っていると残ってしまうので、
  // アーカイブフォルダとその中の増減は、落ち着くのを待たない 'raw' でも受け取る。
  // 'change' は、Windows ではメニューを作るための読み取りでも届くことがあり、作り直しを繰り返しかねないので使わない
  watcher.on('raw', (event, file, details) => {
    const {watchedPath} = details as {watchedPath?: string};
    if (event !== 'rename' || !watchedPath) {
      return;
    }
    const changed = path.resolve(watchedPath, file ?? '');
    if (changed === archiveFolder || path.dirname(changed) === archiveFolder) {
      updateMenuSoon();
    }
  });
  // 監視の準備が終わる前に増えたファイルは、イベントが届かないことがあるので、終わったら見直す
  watcher.on('ready', () => {
    if (postManager.folder === folder) {
      postManager.refreshAll();
      updateMenuSoon();
    }
  });
}

// まとめて変更されたときに何度も作り直さないよう、少し待ってからメニューを作り直す
let menuTimer: NodeJS.Timeout | undefined;
function updateMenuSoon() {
  clearTimeout(menuTimer);
  menuTimer = setTimeout(updateMenu, 100);
}

async function selectFolder() {
  const {canceled, filePaths} = await dialog.showOpenDialog({
    title: '付箋フォルダを選択してください。',
    properties: ['openDirectory', 'createDirectory']
  });
  if (!canceled && filePaths[0]) {
    await watcher?.close();

    postManager.changeFolder(filePaths[0]);
    watchFolder();
    settingsWindow.notifyChanged();
  }
}

// 完全に削除する。確認ダイアログで「今後はこのダイアログを表示しない」を付けると設定が変わるので、設定の画面にも知らせる
async function deletePermanently(webContents: WebContents) {
  await postManager.deletePermanently(webContents);
  settingsWindow.notifyChanged();
}

// Cmd+W（Windows では Ctrl+W）。付箋ならアーカイブし、設定やフォントを選ぶウィンドウなら閉じる
function closeOrArchive() {
  const window = BrowserWindow.getFocusedWindow();
  if (window && settingsWindow.is(window)) {
    settingsWindow.close();
    return;
  }
  if (window && fontWindow.is(window)) {
    fontWindow.close();
    return;
  }
  withFocusedPost((w) => postManager.archive(w));
}

function createMenu() {
  const menuTemplate: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        ...unopenedMenuItems(),
        { label: `${app.name} について`, icon: menuIcon('info.circle'), click: () => void showAbout() },
        // Windows ではトレイのメニューに出す
        ...(process.platform === 'darwin' ? [updateMenuItem()] : []),
        { type: 'separator' },
        { label: '設定...', icon: menuIcon('gearshape'), accelerator: 'CmdOrCtrl+,', click: () => settingsWindow.open() },
        { type: 'separator' },
        { label: '付箋フォルダを開く', icon: menuIcon('folder'), click: () => void shell.openPath(postManager.folder) },
        { label: 'アーカイブを開く', icon: menuIcon('archivebox'), click: () => void postManager.openArchive() },
        { label: '終了', icon: menuIcon('power'), accelerator: process.platform === 'darwin' ? 'Cmd+Q' : undefined, click: () => app.quit() }
      ]
    },
    {
      label: 'ファイル',
      submenu: [
        { label: '新しい付箋', icon: menuIcon('square.and.pencil'), accelerator: 'CmdOrCtrl+N', click: () => addPost('md') },
        { label: '新しいテキストの付箋', icon: menuIcon('doc.badge.plus'), accelerator: 'Shift+CmdOrCtrl+N', click: () => addPost('txt') },
        { type: 'separator' },
        { label: 'アーカイブ', icon: menuIcon('archivebox'), accelerator: ARCHIVE_KEY, click: closeOrArchive },
        { type: 'separator' },
        { label: '完全に削除...', icon: menuIcon('trash'), accelerator: DELETE_KEY, click: () => withFocusedPost(deletePermanently) },
        { type: 'separator' },
        restoreMenu()
      ]
    },
    {
      label: "編集",
      submenu: [
        {
          label: "取り消す",
          icon: menuIcon("arrow.uturn.backward"),
          accelerator: "CmdOrCtrl+Z",
          role: "undo"
        },
        {
          label: "やり直す",
          icon: menuIcon("arrow.uturn.forward"),
          accelerator: "Shift+CmdOrCtrl+Z",
          role: "redo"
        },
        { type: "separator" },
        {
          label: "コピー",
          icon: menuIcon("doc.on.doc"),
          accelerator: "CmdOrCtrl+C",
          role: "copy"
        },
        {
          label: "ペースト",
          icon: menuIcon("doc.on.clipboard"),
          accelerator: "CmdOrCtrl+V",
          role: "paste"
        },
        {
          label: "カット",
          icon: menuIcon("scissors"),
          accelerator: "CmdOrCtrl+X",
          role: "cut"
        },
        {
          label: "すべて選択",
          icon: menuIcon("character.textbox"),
          accelerator: "CmdOrCtrl+A",
          role: "selectAll",
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);
}

function createTrayMenu() {
  const menuTemplate: MenuItemConstructorOptions[] = [
    ...unopenedMenuItems(),
    { label: '新しい付箋', icon: menuIcon('square.and.pencil'), click: () => addPost('md') },
    { label: '新しいテキストの付箋', icon: menuIcon('doc.badge.plus'), click: () => addPost('txt') },
    restoreMenu(),
    { label: '設定...', icon: menuIcon('gearshape'), click: () => settingsWindow.open() },
    { label: '付箋フォルダを開く', icon: menuIcon('folder'), click: () => void shell.openPath(postManager.folder) },
    { label: 'アーカイブを開く', icon: menuIcon('archivebox'), click: () => void postManager.openArchive() },
    { label: `${app.name} について`, icon: menuIcon('info.circle'), click: () => void showAbout() },
    // 配布しているのは macOS 版と Windows 版だけ
    ...(process.platform === 'win32' ? [updateMenuItem()] : []),
    { label: '終了', icon: menuIcon('power'), click: () => app.quit() }
  ];

  tray?.setContextMenu(Menu.buildFromTemplate(menuTemplate));
}

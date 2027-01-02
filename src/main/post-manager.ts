import {BrowserWindow, dialog, shell, type ContextMenuParams, type IpcMain, type WebContents} from 'electron';
import {watch} from 'chokidar';
import {isUtf8} from 'buffer';
import path from 'path';
import fs from 'fs';
import {INITIAL_FONT, parseFont} from '../shared/font';
import {DEFAULT_POST_COLOR, isPostColor, type AppStatus, type ImageInput, type PostColor, type PostFont, type PostInit, type PostState} from '../shared/types';
import {devServerUrl} from './dev-server';
import {formatDate} from './format-date';
import {GUIDE_CONTENT, GUIDE_FILE, GUIDE_SIZE} from './guide';
import {headerHover} from './header-hover';
import {findPostImages, findUnusedImages, readHead, removeImages, saveImage, type PostImages} from './image-store';
import {realPathInside} from './inside';

// 開いている付箋1枚ぶんの情報
interface Instance extends PostState {
  path: string;
  // 入力したがまだ保存していない内容（フォーカスを外したときに保存する）
  draft?: string;
  // 最後に保存したときのファイルのサイズと更新日時。外での変更と、自分で保存したものを見分ける
  saved?: {size: number; mtimeMs: number};
  // 付箋として扱えなくなったので閉じているところか。何度も知らせないため
  closing?: boolean;
  // アプリで新しく作った付箋か（起動時に開いたもの、外から追加されたもの、アーカイブから戻したものは含めない）
  isNew?: boolean;
}

// メニューから付箋に戻せる、アーカイブした付箋
export interface ArchivedPost {
  path: string;
  // 内容の最初の行。文字のある行がなければ元のファイル名
  title: string;
  archivedAt: Date;
}

// テキストのつもりで置いたと思われるのに、付箋として開けない理由
// （1MB を超えている、UTF-8 ではない、付箋フォルダの外へのシンボリックリンク）
type UnopenableReason = 'tooLarge' | 'notUtf8' | 'outsideLink';

const REASON_LABELS: Record<UnopenableReason, string> = {
  tooLarge: '1MB を超えています',
  notUtf8: '文字コードが UTF-8 ではありません',
  outsideLink: '付箋フォルダの外へのリンクです'
};

// 開いた後に、外での変更で付箋として扱えなくなった理由
type CloseReason = Extract<UnopenableReason, 'tooLarge' | 'outsideLink'>;

// 付箋を閉じたときに知らせる、理由と戻し方
const CLOSE_MESSAGES: Record<CloseReason, {reason: string; detail: string}> = {
  tooLarge: {
    // 「〇〇」が、に続けるので、数字の前に空白を入れる
    reason: ' 1MB を超えた',
    detail: 'ファイルは付箋フォルダに残っています。1MB 以下にすると、また付箋として開きます。'
  },
  outsideLink: {
    reason: '付箋フォルダの外へのリンクに置き換わった',
    detail: 'リンク先のファイルは変更していません。リンクを普通のファイルに置き換えると、また付箋として開きます。'
  }
};

// 開けないファイルのダイアログに並べる件数
const MAX_UNOPENABLE_LINES = 10;

// 新しく作る付箋の拡張子（Markdown かプレーンテキストか）
export type NewPostExtension = 'md' | 'txt';

const newInstance = (color: PostColor, font: PostFont): Instance => ({path: '', bounds: {}, autoResize: false, color, font});

let windows: BrowserWindow[] = [];
const instances = new WeakMap<BrowserWindow, Instance>();

export default class PostManager {
  folder = '';
  // 表示待ちの付箋の数が変わったときに呼ばれる
  onWaitingChange: () => void = () => {};
  // 開いている付箋の数が変わったときに呼ばれる
  onOpenCountChange: () => void = () => {};
  // 付箋として開けないファイルが変わったときに呼ばれる。続けて何度も呼ばれることがある
  onUnopenableChange: () => void = () => {};
  // アーカイブフォルダの中身を変えたときに呼ばれる
  onArchiveChange: () => void = () => {};
  // 次回起動時に引き継ぐ設定（付箋フォルダなど）や、付箋の色を変えたときに呼ばれる
  onSettingsChange: () => void = () => {};
  // 付箋の本文を右クリックしたときに呼ばれる
  onContextMenu: (window: BrowserWindow, params: ContextMenuParams) => void = () => {};
  // ファイル名ごとの状態。constructor や __proto__ という名前のファイルもあり得るので、オブジェクトではなく Map にする
  #all = new Map<string, Instance>();
  #maxPosts = 0;
  #confirmPermanentDelete = true;
  #archiveNoticeShown = false;
  #newPostColor: PostColor = DEFAULT_POST_COLOR;
  #newPostFont: PostFont = INITIAL_FONT;
  // 上限を超えたため開いていない付箋ファイル（フルパス）
  #waiting: string[] = [];
  // 付箋フォルダにあるが、付箋として開けないファイル（フルパス）とその理由
  #unopenable = new Map<string, UnopenableReason>();
  #stopped = false;

  // 開いている付箋をすべて、ほかのアプリのウィンドウより前に出す
  showAll() {
    for (const window of windows) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.show();
      headerHover.raise(window);
    }
  }

  // firstRun は初めての起動か。付箋フォルダが空なら、使い方の付箋を作る
  start(status: AppStatus, firstRun: boolean) {
    const all = new Map<string, Instance>();
    for (const [file, state] of Object.entries(status.posts)) {
      // 色の記録がない以前の版の状態と、正しくない値は、既定の色にする
      const color = isPostColor(state?.color) ? state.color : DEFAULT_POST_COLOR;
      const font = parseFont(state?.font);
      all.set(file, {...newInstance(color, font), ...state, color, font});
    }

    this.folder = status.folder;
    this.#maxPosts = status.maxPosts;
    this.#confirmPermanentDelete = status.confirmPermanentDelete;
    this.#archiveNoticeShown = status.archiveNoticeShown;
    this.#newPostColor = status.newPostColor;
    this.#newPostFont = status.newPostFont;
    this.#all = all;
    ensureFolder(this.folder);

    if (firstRun && isEmptyFolder(this.folder)) {
      fs.writeFileSync(path.join(this.folder, GUIDE_FILE), GUIDE_CONTENT);
      this.#all.set(GUIDE_FILE, {...newInstance(this.#newPostColor, this.#newPostFont), bounds: {...GUIDE_SIZE}});
    }

    const files = openAll(this);

    // もう存在しない付箋の状態は捨てる（表示待ちのものは残す）
    for (const file of this.#all.keys()) {
      if (!files.includes(file)) {
        this.#all.delete(file);
      }
    }
  }

  changeFolder(folder: string) {
    this.#waiting = [];
    this.#unopenable.clear();
    // メニューを操作してもフォーカスは外れないことがあるので、閉じる前に保存しておく
    saveDrafts();
    closeAll();

    this.folder = folder;
    this.#all = new Map();
    ensureFolder(this.folder);

    openAll(this);
    this.onOpenCountChange();
    this.onWaitingChange();
    this.onSettingsChange();
  }

  stop() {
    // 終了時にウィンドウが閉じても、表示待ちの付箋を開かないようにする
    this.#stopped = true;
    // フォーカスを外さずに終了したときの編集を失わないよう、未保存の内容を書き込む
    saveDrafts();
  }

  // 状態ファイルに書き込む、いまの状態
  get status(): AppStatus {
    // 書き込むのは開いている付箋と表示待ちの付箋の状態だけ（表示待ちのうち、待っている間に消えたものは除く）
    const posts = new Map<string, PostState>();
    const fullPaths = [
      ...windows.map((window) => instances.get(window)?.path ?? ''),
      ...this.#waiting.filter((fullPath) => isPostFile(fullPath, this.folder))
    ];
    for (const fullPath of fullPaths) {
      const file = path.basename(fullPath);
      const instance = this.#all.get(file);
      if (instance) {
        posts.set(file, {autoResize: instance.autoResize, bounds: instance.bounds, color: instance.color, font: instance.font});
      }
    }

    return {
      folder: this.folder,
      maxPosts: this.#maxPosts,
      confirmPermanentDelete: this.#confirmPermanentDelete,
      archiveNoticeShown: this.#archiveNoticeShown,
      newPostColor: this.#newPostColor,
      newPostFont: this.#newPostFont,
      posts: Object.fromEntries(posts)
    };
  }

  // 開いている付箋の数
  get openCount(): number {
    return windows.length;
  }

  // 表示している付箋が上限に達しているか
  get isFull(): boolean {
    return windows.length >= this.#maxPosts;
  }

  get maxPosts(): number {
    return this.#maxPosts;
  }

  // 完全に削除するときに確認ダイアログを出すか（設定の画面から変えられる）
  get confirmPermanentDelete(): boolean {
    return this.#confirmPermanentDelete;
  }

  set confirmPermanentDelete(confirm: boolean) {
    this.#confirmPermanentDelete = confirm;
    this.onSettingsChange();
  }

  // 新しく作る付箋と、保存した状態がない付箋の色（設定の画面から変えられる）
  get newPostColor(): PostColor {
    return this.#newPostColor;
  }

  set newPostColor(color: PostColor) {
    this.#newPostColor = color;
    this.onSettingsChange();
  }

  // 初めて開く付箋に使うフォント（設定の画面から変えられる）。すでに状態のある付箋のフォントは変わらない
  get newPostFont(): PostFont {
    return this.#newPostFont;
  }

  set newPostFont(font: PostFont) {
    this.#newPostFont = font;
    this.onSettingsChange();
  }

  // 上限を超えたため表示を待っている付箋の数
  get waitingCount(): number {
    return this.#waiting.length;
  }

  // 付箋として開けないファイルの数
  get unopenableCount(): number {
    return this.#unopenable.size;
  }

  // 付箋フォルダのファイルを付箋として開けるか。開けないファイルは、理由を覚えておく
  canOpen(fullPath: string): boolean {
    const kind = checkFile(fullPath, this.folder);
    this.#setUnopenable(fullPath, kind === 'post' || kind === 'ignored' ? null : kind);
    return kind === 'post';
  }

  #setUnopenable(fullPath: string, reason: UnopenableReason | null) {
    if ((this.#unopenable.get(fullPath) ?? null) === reason) {
      return;
    }
    if (reason) {
      this.#unopenable.set(fullPath, reason);
    } else {
      this.#unopenable.delete(fullPath);
    }
    this.onUnopenableChange();
  }

  // 付箋フォルダ直下のファイルが増えた・変わった・消えたときに呼ぶ。開けるようになっていたら付箋として開く
  refresh(fullPath: string) {
    // 開いている付箋のファイルの変更は、付箋ごとの監視で扱う
    if (!isOpen(fullPath) && !this.#waiting.includes(fullPath) && this.canOpen(fullPath)) {
      this.open(fullPath);
    }
  }

  // 付箋フォルダ直下のファイルをすべて調べ、まだ開いていないものがあれば開く
  refreshAll() {
    for (const file of fs.readdirSync(this.folder)) {
      this.refresh(path.join(this.folder, file));
    }
  }

  // 付箋として開けないファイルの名前と理由をダイアログで見せる
  async showUnopenable() {
    const lines = [...this.#unopenable]
      .map(([fullPath, reason]) => `${path.basename(fullPath)}: ${REASON_LABELS[reason]}`)
      .toSorted((a, b) => a.localeCompare(b));
    const rest = lines.length - MAX_UNOPENABLE_LINES;
    await this.#showWithFolder({
      message: '付箋として開けないファイルがあります。',
      detail: [
        ...lines.slice(0, MAX_UNOPENABLE_LINES),
        ...(rest > 0 ? [`ほか ${rest} 件`] : []),
        '',
        '付箋フォルダに置いた、1MB 以下の UTF-8 のテキストを付箋として開きます。'
      ].join('\n')
    });
  }

  // 「付箋フォルダを開く」のボタンを付けてダイアログを出す
  async #showWithFolder(options: {message: string; detail: string}) {
    const {response} = await dialog.showMessageBox({
      type: 'info',
      ...options,
      buttons: ['OK', '付箋フォルダを開く'],
      defaultId: 0,
      cancelId: 0
    });
    if (response === 1) {
      await shell.openPath(this.folder);
    }
  }

  // 外での変更で扱えなくなったファイルの付箋を閉じる。急に消えたように見えないよう、理由を知らせる
  #closeWithReason(window: BrowserWindow, instance: Instance, reason: CloseReason) {
    if (instance.closing || window.isDestroyed()) {
      return;
    }
    instance.closing = true;
    const lostDraft = instance.draft !== undefined;
    delete instance.draft;
    window.close();
    this.#setUnopenable(instance.path, reason);
    void this.#showWithFolder({
      message: `「${path.basename(instance.path)}」が${CLOSE_MESSAGES[reason].reason}ので、付箋を閉じました。`,
      detail: CLOSE_MESSAGES[reason].detail +
        (lostDraft ? '\n保存していなかった編集は残っていません。' : '')
    });
  }

  // 付箋として開く。上限に達しているときは表示待ちにし、空きが出たら開く
  open(fullPath: string, {isNew = false} = {}) {
    // 自分で作った付箋は add() で開くので、あとから届くフォルダ監視の 'add' では開き直さない
    if (isOpen(fullPath) || this.#waiting.includes(fullPath)) {
      return;
    }
    if (this.isFull) {
      this.#waiting.push(fullPath);
      this.onWaitingChange();
      return;
    }

    let width = 200, height = 200;
    const file = path.basename(fullPath);
    let instance = this.#all.get(file);
    let bounds: Partial<Electron.Rectangle> | undefined;

    if (instance && instance.bounds.width && instance.bounds.height) {
      bounds = instance.bounds;
      width = instance.bounds.width;
      height = instance.bounds.height;
    } else {
      // 一度も動かしていない付箋の状態には位置・サイズがないので、色とフォントだけを引き継ぐ
      instance = newInstance(instance?.color ?? this.#newPostColor, instance?.font ?? this.#newPostFont);
      this.#all.set(file, instance);
    }

    const window = new BrowserWindow({
      width, height, x: bounds?.x, y: bounds?.y,
      frame: false, show: false,
      fullscreen: false, minimizable: true, maximizable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js')
      }
    });

    // Windows で拡大率が 100% 以外のとき、渡した大きさと getBounds() が 1px 前後ずれ、
    // 保存して開き直すたびに大きくなっていく。ずれを差し引いて合わせ直す
    // （resize / move のハンドラーを付ける前に行う）
    if (process.platform === 'win32' && bounds) {
      const saved = {...window.getBounds(), ...bounds};
      window.setBounds(saved);
      const actual = window.getBounds();
      window.setBounds({
        x: saved.x * 2 - actual.x, y: saved.y * 2 - actual.y,
        width: saved.width * 2 - actual.width, height: saved.height * 2 - actual.height
      });
    }

    windows.push(window);
    headerHover.add(window);
    this.onOpenCountChange();

    instance.path = fullPath;
    instance.isNew = isNew;
    instances.set(window, instance);

    // dev では Vite の開発サーバー、ビルド後は out/renderer の HTML を読み込む。
    // 一瞬でも別の色で表示しないよう、画面が最初に描くときに使う色を URL で渡す
    const {color} = instance;
    if (devServerUrl) {
      void window.loadURL(`${devServerUrl}?color=${color}`);
    } else {
      void window.loadFile(path.join(__dirname, '../renderer/index.html'), {query: {color}});
    }

    const updateBounds = () => {
      Object.assign(instance.bounds, window.getBounds());
    };
    window.on('resize', updateBounds);
    window.on('move', updateBounds);

    // Markdown のプレビューのリンクなどで、付箋のウィンドウ自体が別のページへ移らないようにする。
    // 移った先のページにも preload の API が公開され、付箋を書き換えたり消したりできてしまうため
    window.webContents.on('will-navigate', (event, url) => {
      // 開発時の再読み込み（同じページ）は止めない
      if (url === window.webContents.getURL()) {
        return;
      }
      event.preventDefault();
      openExternal(url);
    });
    // Cmd+クリックなどで新しいウィンドウを開こうとしたときも、アプリ内では開かない
    window.webContents.setWindowOpenHandler(({url}) => {
      openExternal(url);
      return {action: 'deny'};
    });

    window.webContents.on('context-menu', (_event, params) => this.onContextMenu(window, params));

    window.webContents.on('before-input-event', (event, input) => {
      const isDevToolsKey = input.type === 'keyDown' && input.shift &&
        (input.meta || input.control) && input.key.toLowerCase() === 'i';
      if (isDevToolsKey) {
        window.webContents.toggleDevTools();
        event.preventDefault();
      }
    });

    // 付箋ファイルの変更を画面へ反映し、削除されたり扱えなくなったりしたら付箋を閉じる
    const fileWatcher = watch(fullPath);
    fileWatcher.on('change', () => {
      // アプリごと固まったり、付箋フォルダの外のファイルを見せたりしないよう、読む前に確かめる
      const reason = closeReason(instance);
      if (reason) {
        this.#closeWithReason(window, instance, reason);
        return;
      }
      const content = readPost(fullPath);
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
      windows = windows.filter((win) => win !== window);
      // 閉じた付箋の状態は捨てる。同じ名前で作り直した付箋に、前の位置やサイズを引き継がないため。
      // 付箋フォルダを変更したあとに届いたときは、新しいフォルダの同じ名前の付箋の状態を消さないよう、自分の状態のときだけ消す
      if (this.#all.get(file) === instance) {
        this.#all.delete(file);
      }
      this.#openWaiting();
      this.onOpenCountChange();
    });
  }

  // 新しい付箋を作って開く。extension は Markdown（md）かプレーンテキスト（txt）か。
  // 上限に達しているときは作らずに false を返す
  add(extension: NewPostExtension = 'md'): boolean {
    if (this.isFull) {
      return false;
    }
    const fullPath = getNewFullPath(this.folder, extension);
    fs.writeFileSync(fullPath, '');
    // 空ファイルなので判定や書き込み完了を待たずにすぐ開く
    this.open(fullPath, {isNew: true});
    return true;
  }

  // 空きがあれば、表示待ちの付箋を更新日時の新しい順に開く。待っている間に消えたものは飛ばす
  #openWaiting() {
    if (this.#stopped || this.#waiting.length === 0) {
      return;
    }
    // 待っている間に外で書き換えられることもあるので、開く時点の更新日時で並べる
    this.#waiting = newestFirst(this.#waiting);
    while (!this.isFull && this.#waiting.length > 0) {
      const fullPath = this.#waiting.shift()!;
      if (path.dirname(fullPath) === this.folder && this.canOpen(fullPath)) {
        this.open(fullPath);
      }
    }
    this.onWaitingChange();
  }

  // 付箋の画面(webContents)からのIPCを受け付ける
  registerIpc(ipcMain: IpcMain) {
    ipcMain.handle('post:init', (e): PostInit => {
      const {window, instance} = resolve(e.sender);
      // 開いてから画面の準備ができるまでに、大きくなったり差し替えられたりしたとき。監視では変更として届かないことがある
      const reason = closeReason(instance);
      if (reason) {
        this.#closeWithReason(window, instance, reason);
      }
      const file = path.basename(instance.path);
      return {
        // 読めなかったときは空の付箋として表示する
        content: (reason ? null : readPost(instance.path)) ?? '',
        autoResize: instance.autoResize,
        color: instance.color,
        fileName: isMarkitPost(file) ? null : file,
        markdown: isMarkdown(file),
        text: isText(file),
        isNew: instance.isNew === true,
        font: instance.font
      };
    });
    // フォーカスを外すたびに届くので、中身が変わったときだけ書き込む（更新日時を変えないため）
    ipcMain.on('post:save', (e, content: string) => {
      const {window, instance} = resolve(e.sender);
      // 監視で変更に気づく前に届いたとき。保存できないので、ここで閉じて知らせる
      const reason = closeReason(instance);
      if (reason) {
        this.#closeWithReason(window, instance, reason);
        return;
      }
      delete instance.draft;
      savePost(instance, content);
    });
    // 入力のたびに届く。ファイルには書かず、終了時などに保存するため覚えておくだけ
    ipcMain.on('post:draft', (e, content: string) => {
      resolve(e.sender).instance.draft = content;
    });
    ipcMain.handle('post:save-images', (e, images: ImageInput[]) => {
      const {window, instance} = resolve(e.sender);
      return isMarkdown(path.basename(instance.path)) ? saveImages(window, instance, images) : [];
    });
    ipcMain.on('post:set-auto-resize', (e, autoResize: boolean) => {
      resolve(e.sender).instance.autoResize = autoResize;
    });
    ipcMain.on('post:grow-height', (e, delta: number) => {
      const {window} = resolve(e.sender);
      const [width, height] = window.getSize();
      window.setSize(width, height + delta);
    });
    ipcMain.on('post:show', (e) => {
      const {window} = resolve(e.sender);
      // 起動と同時に付箋を作ったときなど、先に開いた付箋の準備があとから終わっても、
      // 新しく作った付箋からフォーカスを奪わず、その後ろに表示する
      const newer = windows.slice(windows.indexOf(window) + 1)
        .findLast((win) => instances.get(win)?.isNew && win.isVisible());
      if (newer) {
        window.showInactive();
        headerHover.raise(window);
        newer.moveTop();
        headerHover.raise(newer);
        return;
      }
      window.show();
      headerHover.raise(window);
    });
    ipcMain.on('post:open-link', (_e, url: string) => openExternal(url));
  }

  // 付箋のフォント
  font(window: BrowserWindow): PostFont {
    return resolve(window.webContents).instance.font;
  }

  // その付箋だけのフォントを変える。付箋ファイルには触れず、状態ファイルに書き込む
  setFont(window: BrowserWindow, font: PostFont) {
    resolve(window.webContents).instance.font = font;
    window.webContents.send('post:font-changed', font);
    this.onSettingsChange();
  }

  // 付箋のウィンドウか
  isPost(window: BrowserWindow): boolean {
    return instances.has(window);
  }

  // 編集中の付箋をプレビューにできるか。Markdown ではない付箋と、内容が空の付箋にはプレビューがない
  canPreview(webContents: WebContents): boolean {
    const {instance} = resolve(webContents);
    return isMarkdown(path.basename(instance.path)) && Boolean(instance.draft ?? readPost(instance.path));
  }

  // 付箋の色
  colorOf(webContents: WebContents): PostColor {
    return resolve(webContents).instance.color;
  }

  // 付箋の色を変えて、すぐに保存する。付箋ファイルには触れない
  setColor(webContents: WebContents, color: PostColor) {
    resolve(webContents).instance.color = color;
    webContents.send('post:color-changed', color);
    this.onSettingsChange();
  }

  // 付箋をプレビューにする。保存は、画面が入力欄からフォーカスを外すときにする
  showPreview(webContents: WebContents) {
    webContents.send('post:show-preview');
  }

  // 付箋ファイルをアーカイブフォルダに移して付箋を閉じる。確認はしない（付箋フォルダに戻せるため）
  archive(webContents: WebContents) {
    const {window, instance} = resolve(webContents);
    let moved = false;
    try {
      // 未保存の編集も含めて残す
      if (instance.draft !== undefined) {
        savePost(instance, instance.draft);
        delete instance.draft;
      }
      if (fs.statSync(instance.path, {throwIfNoEntry: false})?.size === 0) {
        // 空の付箋は残さない
        fs.rmSync(instance.path, {force: true});
      } else if (fs.existsSync(instance.path)) {
        moveToArchive(instance.path, this.archiveFolder);
        moved = true;
      }
      // 外で消されたなどでファイルがないときは、移すものがないので閉じるだけにする
    } catch (error) {
      void dialog.showMessageBox(window, {
        type: 'error',
        message: `「${path.basename(instance.path)}」をアーカイブできませんでした。`,
        detail: String(error)
      });
      return;
    }
    window.close();
    if (moved) {
      this.onArchiveChange();
    }
    if (moved && !this.#archiveNoticeShown) {
      this.#archiveNoticeShown = true;
      this.onSettingsChange();
      void this.#showArchiveNotice();
    }
  }

  // 付箋がどこへ行ったかわかるよう、初めてアーカイブしたときだけ見返し方を知らせる
  async #showArchiveNotice() {
    const menu = process.platform === 'darwin' ? 'markit メニュー' : 'トレイアイコンのメニュー';
    const {response} = await dialog.showMessageBox({
      type: 'info',
      message: 'アーカイブしました。',
      detail: `${menu}の「アーカイブを開く」で、いつでも見返せます。`,
      buttons: ['OK', 'アーカイブを開く'],
      defaultId: 0,
      cancelId: 0
    });
    if (response === 1) {
      await this.openArchive();
    }
  }

  // アーカイブした付箋ファイルを置くフォルダ。サブフォルダなので、中のファイルは付箋にならない
  get archiveFolder(): string {
    return path.join(this.folder, 'archive');
  }

  // 最近アーカイブした付箋を、新しい順に limit 件まで返す
  recentArchives(limit: number): ArchivedPost[] {
    let files: string[];
    try {
      files = fs.readdirSync(this.archiveFolder);
    } catch {
      // まだアーカイブしていないとき
      return [];
    }
    const archives: ArchivedPost[] = [];
    // 名前は日時で始まるので、名前の逆順が新しい順になる
    for (const file of files.toSorted().toReversed()) {
      if (archives.length >= limit) {
        break;
      }
      const parsed = parseArchiveName(file);
      const fullPath = path.join(this.archiveFolder, file);
      if (parsed && isPostFile(fullPath, this.folder)) {
        const title = firstLine(readPost(fullPath) ?? '') || parsed.original;
        archives.push({path: fullPath, title, archivedAt: parsed.archivedAt});
      }
    }
    return archives;
  }

  // アーカイブした付箋を、元の名前で付箋フォルダに戻して開く。上限に達しているときは戻さずに false を返す
  restore(fullPath: string): boolean {
    if (this.isFull) {
      return false;
    }
    const file = path.basename(fullPath);
    try {
      const dest = getRestorePath(this.folder, parseArchiveName(file)?.original ?? file);
      fs.renameSync(fullPath, dest);
      this.open(dest);
    } catch (error) {
      void dialog.showMessageBox({type: 'error', message: `「${file}」を付箋に戻せませんでした。`, detail: String(error)});
    }
    this.onArchiveChange();
    return true;
  }

  // アーカイブフォルダを Finder（エクスプローラー）で開く。まだなければ作ってから開く
  async openArchive() {
    let error: string;
    try {
      ensureFolder(this.archiveFolder);
      error = await shell.openPath(this.archiveFolder);
    } catch (e) {
      error = String(e);
    }
    if (error) {
      void dialog.showMessageBox({type: 'error', message: 'アーカイブを開けませんでした。', detail: error});
    }
  }

  // 使っていない取り込み画像を、確認してから消す。ゴミ箱を通さないので戻せない。
  // 自動では消さず、設定の「片付ける...」を押したときだけ調べる
  async cleanUnusedImages(parent?: BrowserWindow) {
    const show = (options: Electron.MessageBoxOptions) => parent && !parent.isDestroyed()
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options);
    const imagesFolder = path.join(this.folder, 'images');
    const found = findUnusedImages(this.folder, allDrafts());
    if (found.unreadable.length > 0) {
      await show({
        type: 'warning',
        message: '読めないファイルがあるため、画像を片付けませんでした。',
        detail: `使われている画像かもしれないので、何も消していません。\n${found.unreadable.join('\n')}`
      });
      return;
    }
    if (found.remove.length === 0) {
      await show({type: 'info', message: '使っていない画像はありません。'});
      return;
    }
    let response: number;
    do {
      ({response} = await show({
        type: 'warning',
        message: `使っていない画像 ${found.remove.length} 枚（${formatSize(found.size)}）を削除しますか？`,
        detail: 'ゴミ箱には移さないので、元に戻せません。\n付箋やアーカイブのどのファイルにも名前が書かれていない画像です。',
        buttons: ['削除', 'キャンセル', 'images フォルダを開く'],
        defaultId: 1,
        cancelId: 1
      }));
      if (response === 2) {
        // 中を見たあとで、もう一度確認に戻る
        await shell.openPath(imagesFolder);
      }
    } while (response === 2);
    if (response !== 0) {
      return;
    }
    // 確認しているあいだに付箋で使われたかもしれないので、消す直前に調べ直す
    const latest = findUnusedImages(this.folder, allDrafts());
    if (latest.unreadable.length > 0) {
      await show({
        type: 'warning',
        message: '読めないファイルがあるため、画像を片付けませんでした。',
        detail: `使われている画像かもしれないので、何も消していません。\n${latest.unreadable.join('\n')}`
      });
      return;
    }
    const left = removeImages(latest.remove);
    await show(left.length > 0
      ? {
        type: 'error',
        message: `画像 ${left.length} 枚を消せませんでした。`,
        detail: left.map((image) => path.basename(image)).join('\n')
      }
      : {type: 'info', message: `使っていない画像 ${latest.remove.length} 枚を削除しました。`});
  }

  // 確認してから付箋ファイルを削除して付箋を閉じる。ゴミ箱を通さないので戻せない。
  // 確認で「今後はこのダイアログを表示しない」を付けて削除したら、以後は確認しない。
  // 付箋に入れた画像も、ほかで使っていなければ一緒に消す
  async deletePermanently(webContents: WebContents) {
    const {window, instance} = resolve(webContents);
    const confirmed = this.#confirmPermanentDelete;
    if (confirmed) {
      const {response, checkboxChecked} = await dialog.showMessageBox(window, {
        type: 'warning',
        message: `「${path.basename(instance.path)}」を完全に削除しますか？`,
        detail: [
          'ゴミ箱には移さないので、元に戻せません。',
          'バックアップやクラウドの履歴に残っている内容は消えません。',
          ...describeImages(imagesOf(instance))
        ].join('\n'),
        buttons: ['削除', 'キャンセル'],
        defaultId: 1,
        cancelId: 1,
        checkboxLabel: '今後はこのダイアログを表示しない'
      });
      if (response !== 0 || window.isDestroyed()) {
        return;
      }
      if (checkboxChecked) {
        this.confirmPermanentDelete = false;
      }
    }
    // 確認しているあいだに、ほかの付箋で使われたかもしれないので、消す直前に調べ直す
    const {remove, unknown} = imagesOf(instance);
    delete instance.draft;
    fs.rmSync(instance.path, {force: true});
    window.close();
    // 確認しなかったときは、確かめられずに残した画像もここで知らせる
    const left = [...removeImages(remove), ...(confirmed ? [] : unknown)];
    if (left.length > 0) {
      await this.#showWithFolder({
        message: `付箋の画像 ${left.length} 枚を消せませんでした。`,
        detail: `付箋フォルダの images フォルダに残っています。\n${left.map((image) => path.basename(image)).join('\n')}`
      });
    }
  }
}

// IPCの送信元から付箋のウィンドウと情報を引く
function resolve(sender: WebContents) {
  const window = BrowserWindow.fromWebContents(sender);
  const instance = window && instances.get(window);
  if (!window || !instance) {
    throw new Error('付箋ではないウィンドウからの呼び出しです');
  }
  return {window, instance};
}

// 画像を保存し、付箋に書く相対パスを返す。保存できなかったものは、まとめてダイアログで知らせる
function saveImages(window: BrowserWindow, instance: Instance, images: ImageInput[]): string[] {
  const saved: string[] = [];
  const errors: string[] = [];
  for (const image of images) {
    try {
      saved.push(saveImage(path.dirname(instance.path), image));
    } catch (error) {
      errors.push(`${image.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (errors.length > 0) {
    // 保存できた画像を先に付箋に入れられるよう、閉じるのを待たない
    void dialog.showMessageBox(window, {
      type: 'error',
      message: '画像を付箋に入れられませんでした。',
      detail: errors.join('\n')
    });
  }
  return saved;
}

// 開いている付箋の、保存していない編集
function allDrafts(): string[] {
  return windows.map((window) => instances.get(window)?.draft).filter((draft) => draft !== undefined);
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.ceil(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// 付箋に書かれている取り込み画像を、完全に削除するときに消すものと残すものに分ける
function imagesOf(instance: Instance): PostImages {
  const otherDrafts = windows.map((window) => instances.get(window))
    .filter((other) => other !== instance)
    .map((other) => other?.draft ?? '');
  return findPostImages(instance.path, [readPost(instance.path) ?? '', instance.draft ?? ''], otherDrafts);
}

// 完全に削除の確認に書き足す、画像の扱い
function describeImages({remove, shared, unknown}: PostImages): string[] {
  return [
    ...(remove.length > 0 ? [`この付箋の画像 ${remove.length} 枚も消します。`] : []),
    ...(shared.length > 0 ? [`ほかの付箋でも使っている画像 ${shared.length} 枚は残します。`] : []),
    ...(unknown.length > 0 ? [`読めないファイルがあり、使われているか確かめられない画像 ${unknown.length} 枚は残します。`] : [])
  ];
}

// 付箋にするファイルの最大サイズ（これより大きいテキストは付箋として扱いにくいので除外）
const MAX_POST_SIZE = 1024 * 1024;


// 大きすぎるファイルがバイナリかどうかを見る、先頭のバイト数
const BINARY_CHECK_SIZE = 8192;

// 付箋にできるファイルか
function isPostFile(fullPath: string, folder: string): boolean {
  return checkFile(fullPath, folder) === 'post';
}

// 付箋にできるファイルかを調べる。テキストなのに付箋にできないときは、その理由を返す。
// 隠しファイル・フォルダ・バイナリなど、付箋にするつもりで置いたとは限らないものは 'ignored' にする。
// 付箋を編集したときに付箋フォルダ（folder）の外のファイルを書き換えないよう、外へのシンボリックリンクは付箋にしない
function checkFile(fullPath: string, folder: string): 'post' | 'ignored' | UnopenableReason {
  const kind = checkContent(fullPath);
  return kind !== 'ignored' && isOutsideLink(fullPath, folder) ? 'outsideLink' : kind;
}

// folder の外へのシンボリックリンクか。
// アーカイブフォルダ自体をリンクにしている人もいるので、ファイルそのものがリンクのときだけ調べる
function isOutsideLink(fullPath: string, folder: string): boolean {
  try {
    return fs.lstatSync(fullPath).isSymbolicLink() && realPathInside(folder, fullPath) === null;
  } catch (error) {
    // ファイルや行き先がないとき（保存の途中で一瞬消えたときなど）は、触れる外のファイルもない。
    // それ以外の理由で行き先を確かめられないときは、安全なほうにする
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

// ファイルの名前・サイズ・中身から、付箋にできるかを調べる
function checkContent(fullPath: string): 'post' | 'ignored' | 'tooLarge' | 'notUtf8' {
  if (path.basename(fullPath).startsWith('.')) {
    return 'ignored';
  }

  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) {
      return 'ignored';
    }
    if (stat.size > MAX_POST_SIZE) {
      return readHead(fullPath, BINARY_CHECK_SIZE).includes(0) ? 'ignored' : 'tooLarge';
    }
    // 空ファイル（新規作成した付箋）はテキストとして扱う
    if (stat.size === 0) {
      return 'post';
    }

    const bytes = fs.readFileSync(fullPath);
    // NUL を含むものはバイナリとみなす（UTF-16 のテキストもここで外れる）
    if (bytes.includes(0)) {
      return 'ignored';
    }
    return isUtf8(bytes) ? 'post' : 'notUtf8';
  } catch {
    // 読めない（調べる前に消えたときなど）
    return 'ignored';
  }
}

// フォルダ直下の付箋にできるファイルを更新日時の新しい順に開き（上限を超えた分は表示待ち）、そのファイル名を返す
function openAll(post: PostManager): string[] {
  const fullPaths = fs.readdirSync(post.folder)
    .map((file) => path.join(post.folder, file))
    .filter((fullPath) => post.canOpen(fullPath));
  const sorted = newestFirst(fullPaths);
  sorted.forEach((fullPath) => post.open(fullPath));
  return sorted.map((fullPath) => path.basename(fullPath));
}

// 更新日時の新しい順に並べる。日時が同じなら名前順
function newestFirst(fullPaths: string[]): string[] {
  const mtimes = new Map(fullPaths.map((fullPath) => [fullPath, mtime(fullPath)]));
  return fullPaths.toSorted((a, b) =>
    (mtimes.get(b) ?? 0) - (mtimes.get(a) ?? 0) || a.localeCompare(b));
}

function mtime(fullPath: string): number {
  try {
    return fs.statSync(fullPath).mtimeMs;
  } catch {
    return 0;
  }
}

function isOpen(fullPath: string): boolean {
  return windows.some((window) => instances.get(window)?.path === fullPath);
}

// フォルダがなければ作る
function ensureFolder(folder: string) {
  fs.mkdirSync(folder, {recursive: true});
}

// 隠しファイル（.DS_Store など）のほかに何もないフォルダか
function isEmptyFolder(folder: string): boolean {
  return fs.readdirSync(folder).every((file) => file.startsWith('.'));
}

// 付箋ファイルの中身を読む。読めなかったときは null（空ファイルの '' と区別するため）
function readPost(fullPath: string): string | null {
  try {
    return fs.readFileSync(fullPath, 'utf8');
  } catch {
    return null;
  }
}

// 中身が変わったときだけ書き込む（更新日時を変えないため）。
// ファイルがなくなっていたら（外で削除・移動されたなど）作り直さない。
// 外で大きくなりすぎたり、付箋フォルダの外へのリンクに置き換わったりしていたら、上書きしないよう書き込まない
function savePost(instance: Instance, content: string) {
  if (closeReason(instance)) {
    return;
  }
  const current = readPost(instance.path);
  if (current !== null && current !== content) {
    fs.writeFileSync(instance.path, content);
    const {size, mtimeMs} = fs.statSync(instance.path);
    instance.saved = {size, mtimeMs};
  }
}

// 開いている付箋のファイルが、外での変更で付箋として扱えなくなっていれば、その理由を返す。
// ファイルは開いた後に差し替えられることもあるので、読み書きの直前に毎回調べる
function closeReason(instance: Instance): CloseReason | null {
  // 付箋は必ず付箋フォルダの直下にある。フォルダの変更中でも、開いたときのフォルダで調べる
  if (isOutsideLink(instance.path, path.dirname(instance.path))) {
    return 'outsideLink';
  }
  return isTooLarge(instance) ? 'tooLarge' : null;
}

// 開いている付箋のファイルが、外での変更で最大サイズを超えたか。
// 付箋に入力して保存した内容で超えたときは、書いている付箋が消えないよう含めない
function isTooLarge({path: fullPath, saved}: Instance): boolean {
  try {
    const {size, mtimeMs} = fs.statSync(fullPath);
    return size > MAX_POST_SIZE && !(size === saved?.size && mtimeMs === saved.mtimeMs);
  } catch {
    // なくなっているとき
    return false;
  }
}

// 付箋ファイルを、名前の前に日時を付けてアーカイブフォルダに移す。同じ名前のファイルがあれば上書きせず、番号を付ける
function moveToArchive(fullPath: string, archiveFolder: string) {
  ensureFolder(archiveFolder);
  const {name, ext} = path.parse(fullPath);
  const base = `${formatDate(new Date())}_${name}`;
  let dest = path.join(archiveFolder, `${base}${ext}`);
  for (let i = 2; fs.existsSync(dest); i++) {
    dest = path.join(archiveFolder, `${base}-${i}${ext}`);
  }
  fs.renameSync(fullPath, dest);
}

// アーカイブしたファイルの名前を、日時と元のファイル名に分ける。アプリが付ける形の名前でなければ null
function parseArchiveName(file: string): {archivedAt: Date; original: string} | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})_([^.].*)$/.exec(file);
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  return {archivedAt: new Date(year, month - 1, day, hour, minute, second), original: match[7]};
}

// 文字のある最初の行を返す。見出し・引用・リスト・チェックリストの行頭の記号は除く。なければ空
function firstLine(content: string): string {
  for (const line of content.split(/\r?\n/)) {
    const text = line.trim().replace(/^(?:(?:#{1,6}|>|[-*+]|\d+[.)])(?:\s+|$))+(?:\[[ xX]\](?:\s+|$))?/, '');
    if (text) {
      return text;
    }
  }
  return '';
}

// アーカイブから戻すファイルの置き場所。同じ名前があれば上書きせず、別の名前にする
function getRestorePath(folder: string, file: string): string {
  const {name, ext} = path.parse(file);
  if (isMarkitPost(file)) {
    // .md と .txt のどちらかがある番号は使わない（新しい付箋と同じ）
    const taken = ['.md', '.txt'].some((e) => fs.existsSync(path.join(folder, name + e)));
    return taken ? getNewFullPath(folder, ext === '.txt' ? 'txt' : 'md') : path.join(folder, file);
  }
  let dest = path.join(folder, file);
  for (let i = 2; fs.existsSync(dest); i++) {
    dest = path.join(folder, `${name}-${i}${ext}`);
  }
  return dest;
}

// 開いている付箋の未保存の内容をファイルに書き込む
function saveDrafts() {
  for (const window of windows) {
    const instance = instances.get(window);
    if (instance?.draft !== undefined) {
      savePost(instance, instance.draft);
      delete instance.draft;
    }
  }
}

function closeAll() {
  // close() は非同期で 'closed' イベントは後から届くので、先に一覧から外しておく。
  // そうしないと、続けて開く新しいフォルダの付箋が上限の判定で表示待ちになってしまう
  const closing = windows;
  windows = [];
  closing.forEach((window) => window.close());
}

// markit 付箋（アプリで新規に作った付箋）の名前か。以前の版で作った post_0.txt や post_000.txt なども含める。
// 作ったかどうかは記録していないので、外から置いたファイルでもこの名前なら markit 付箋として扱う
function isMarkitPost(file: string): boolean {
  return /^post_\d+\.(md|txt)$/.test(file);
}

// Markdown のファイル名か（編集していないあいだはプレビューで表示する）
function isMarkdown(file: string): boolean {
  return /\.(md|markdown)$/i.test(file);
}

// テキストファイルの名前か（ヘッダーにテキストのマークを出す）
function isText(file: string): boolean {
  return /\.txt$/i.test(file);
}

// post_0.<拡張子>, post_1.<拡張子> … のうち、空いている最小の番号のファイル名を返す（番号に上限はない）。
// .md と .txt のどちらかがある番号は使わない（同じ番号の付箋が 2 つあると紛らわしいため）
function getNewFullPath(folder: string, extension: NewPostExtension): string {
  const files = new Set(fs.readdirSync(folder));

  for (let i = 0; ; i++) {
    if (!files.has(`post_${i}.md`) && !files.has(`post_${i}.txt`)) {
      return path.join(folder, `post_${i}.${extension}`);
    }
  }
}

// http / https のリンクだけ既定のブラウザで開く。file: などは開かない
function openExternal(url: string) {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }
  if (protocol === 'http:' || protocol === 'https:') {
    void shell.openExternal(url);
  }
}

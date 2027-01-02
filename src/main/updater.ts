import {app, dialog, net, shell} from 'electron';
import fs from 'fs';
import path from 'path';
import {bundleOf, canReplace, DMG_NAME, downloadAsset, fetchLatestRelease, installDmg, isNewer, RELEASES_URL, ZIP_NAME, type Fetch, type Release} from './update';
import {canReplaceFolder, finishUpdate, folderOf, installZip} from './update-win';

const fetch: Fetch = (url, init) => net.fetch(url, init);
const isWindows = process.platform === 'win32';

// 何をしているところか。確認やダウンロードのあいだは、メニューの項目を押せなくする
type UpdaterState = 'idle' | 'checking' | 'downloading';

// 「更新を確認...」。新しい版があるかを調べ、利用者が「更新」を選んだら入れ替えて再起動する
export default class Updater {
  #state: UpdaterState = 'idle';
  // 前の更新の片付け。終わる前に次の更新を始めると、新しい作業用のフォルダまで消しかねないので、終わるのを待つ
  #finished: Promise<string | null> = Promise.resolve(null);
  onStateChange: () => void = () => {};

  get state(): UpdaterState {
    return this.#state;
  }

  async check() {
    if (this.#state !== 'idle') {
      return;
    }
    this.#setState('checking');
    try {
      const release = await findRelease();
      if (release && await confirmUpdate(release)) {
        this.#setState('downloading');
        await this.#finished;
        await update(release);
      }
    } finally {
      this.#setState('idle');
    }
  }

  // Windows で起動したときに、前の更新で残ったものを片付け、入れ替えに失敗していたら知らせる
  async finish() {
    this.#finished = finishUpdate(recordFile(), app.getVersion(), app.getPath('exe'));
    const failure = await this.#finished;
    if (failure !== null) {
      await showFailure(`${app.name} を更新できませんでした。`, new Error(failure));
    }
  }

  #setState(state: UpdaterState) {
    this.#state = state;
    this.onStateChange();
  }
}

// 今より新しい版を返す。最新のときや確認できなかったときは、それを知らせて null を返す
async function findRelease(): Promise<Release | null> {
  let release: Release;
  try {
    release = await fetchLatestRelease(fetch, isWindows ? ZIP_NAME : DMG_NAME);
  } catch (error) {
    await showFailure('更新を確認できませんでした。', error);
    return null;
  }
  if (isNewer(release.version, app.getVersion())) {
    return release;
  }
  await dialog.showMessageBox({
    type: 'info',
    message: `${app.name} は最新です。`,
    detail: `バージョン ${app.getVersion()}`,
    buttons: ['OK']
  });
  return null;
}

// 新しい版があることを知らせ、更新するかを聞く。自動で入れ替えられないときは、ダウンロードページを案内する
async function confirmUpdate(release: Release): Promise<boolean> {
  const replaceable = isReplaceable();
  const {response} = await dialog.showMessageBox({
    type: 'info',
    message: '新しいバージョンがあります。',
    detail: `${app.getVersion()} → ${release.version}\n\n` + updateGuide(replaceable),
    buttons: [replaceable ? '更新' : 'ダウンロードページを開く', 'あとで'],
    defaultId: 0,
    cancelId: 1
  });
  if (response !== 0) {
    return false;
  }
  if (!replaceable) {
    await shell.openExternal(RELEASES_URL);
  }
  return replaceable;
}

// 「更新」か「ダウンロードページを開く」を選ぶと、どうなるか
function updateGuide(replaceable: boolean): string {
  if (!isWindows) {
    return replaceable
      ? '「更新」を押すとダウンロードし、終わると自動で再起動します。付箋はそのまま残ります。'
      : `この ${app.name} は自動で入れ替えられないので、ダウンロードして「アプリケーション」フォルダに入れてください。`;
  }
  // 黙って終了すると、落ちたように見えたり、別のプログラムが動くのを不審に思われたりするので、先に伝える
  return replaceable
    ? `「更新」を押すとダウンロードし、終わると ${app.name} をいったん終了します。その後、更新用のプログラムが新しい版に入れ替えて、自動で起動します。\n\nそのあいだ付箋は画面から消えますが、内容はそのまま残ります。`
    : `この ${app.name} は自動で入れ替えられないので、ダウンロードした zip を新しいフォルダに展開し、${app.name} を終了してから、中の markit.exe を起動してください。付箋と設定はそのまま残ります。`;
}

// 配布しているのは、macOS は Apple Silicon 版、Windows は x64 版だけ。開発中は Electron 自体を動かしているので入れ替えない
function isReplaceable(): boolean {
  if (!app.isPackaged) {
    return false;
  }
  const exe = app.getPath('exe');
  return isWindows
    ? process.arch === 'x64' && canReplaceFolder(folderOf(exe))
    : process.arch === 'arm64' && canReplace(bundleOf(exe));
}

// Windows で、更新の途中であることを残しておくファイル
function recordFile(): string {
  return path.join(app.getPath('userData'), 'update.json');
}

async function update(release: Release) {
  try {
    await (isWindows ? installOnWindows(release) : install(release));
  } catch (error) {
    await showFailure(`${app.name} を更新できませんでした。`, error);
    return;
  }
  // Windows では、終了した後に更新用のプログラムが入れ替えて起動する
  if (!isWindows) {
    app.relaunch();
  }
  app.quit();
}

async function install(release: Release) {
  const folder = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'markit-update-'));
  try {
    const dmg = path.join(folder, 'markit.dmg');
    await downloadAsset(fetch, release, dmg);
    await installDmg(dmg, bundleOf(app.getPath('exe')), release.version, process.getSystemVersion());
  } finally {
    await fs.promises.rm(folder, {recursive: true, force: true});
  }
}

async function installOnWindows(release: Release) {
  await installZip({
    download: (file) => downloadAsset(fetch, release, file),
    folder: folderOf(app.getPath('exe')),
    version: release.version,
    recordFile: recordFile(),
    pid: process.pid
  });
}

async function showFailure(message: string, error: unknown) {
  console.error(error);
  const {response} = await dialog.showMessageBox({
    type: 'warning',
    message,
    detail: `${error instanceof Error ? error.message : String(error)}\n\n今のバージョンはそのまま使えます。新しい版は、ダウンロードページから入れることもできます。`,
    buttons: ['ダウンロードページを開く', '閉じる'],
    defaultId: 1,
    cancelId: 1
  });
  if (response === 0) {
    await shell.openExternal(RELEASES_URL);
  }
}

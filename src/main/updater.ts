import {app, dialog, net, shell} from 'electron';
import fs from 'fs';
import path from 'path';
import {bundleOf, canReplace, downloadDmg, fetchLatestRelease, installDmg, isNewer, RELEASES_URL, type Fetch, type Release} from './update';

const fetch: Fetch = (url, init) => net.fetch(url, init);

// 何をしているところか。確認やダウンロードのあいだは、メニューの項目を押せなくする
type UpdaterState = 'idle' | 'checking' | 'downloading';

// 「更新を確認...」。新しい版があるかを調べ、利用者が「更新」を選んだら入れ替えて再起動する
export default class Updater {
  #state: UpdaterState = 'idle';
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
        await update(release);
      }
    } finally {
      this.#setState('idle');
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
    release = await fetchLatestRelease(fetch);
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
    detail: `${app.getVersion()} → ${release.version}\n\n` + (replaceable
      ? '「更新」を押すとダウンロードし、終わると自動で再起動します。付箋はそのまま残ります。'
      : `この ${app.name} は自動で入れ替えられないので、ダウンロードして「アプリケーション」フォルダに入れてください。`),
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

// 配布しているのは Apple Silicon 版だけ。開発中は Electron 自体のバンドルで動いているので入れ替えない
function isReplaceable(): boolean {
  return app.isPackaged && process.arch === 'arm64' && canReplace(bundleOf(app.getPath('exe')));
}

async function update(release: Release) {
  try {
    await install(release);
  } catch (error) {
    await showFailure(`${app.name} を更新できませんでした。`, error);
    return;
  }
  app.relaunch();
  app.quit();
}

async function install(release: Release) {
  const folder = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'markit-update-'));
  try {
    const dmg = path.join(folder, 'markit.dmg');
    await downloadDmg(fetch, release, dmg);
    await installDmg(dmg, bundleOf(app.getPath('exe')), release.version, process.getSystemVersion());
  } finally {
    await fs.promises.rm(folder, {recursive: true, force: true});
  }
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

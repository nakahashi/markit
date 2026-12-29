import {app, dialog, net, shell} from 'electron';
import fs from 'fs';
import path from 'path';
import {bundleOf, canReplace, downloadDmg, fetchLatestRelease, installDmg, isCheckDue, isNewer, RELEASES_URL, type Fetch, type Release} from './update';

// 起動したままでも確認できるよう、この間隔で確認する時期かを見る。確認に失敗したときも、次の回でやり直す
const POLL_INTERVAL = 60 * 60 * 1000;

const fetch: Fetch = (url, init) => net.fetch(url, init);

// 1 日に 1 回、新しい版があるかを確認し、利用者が選んだら入れ替えて再起動する
export default class Updater {
  // 最後に確認できた日時（ISO 8601）
  #lastCheck: string | undefined;
  #onCheck: () => void;
  // 確認からダイアログ、入れ替えまでのあいだ。重ねて確認しないため
  #busy = false;

  constructor(lastCheck: string | undefined, onCheck: () => void) {
    this.#lastCheck = lastCheck;
    this.#onCheck = onCheck;
  }

  get lastCheck(): string | undefined {
    return this.#lastCheck;
  }

  // 配布しているのは Apple Silicon の macOS 版だけなので、それ以外と開発中は確認しない
  start() {
    if (!app.isPackaged || process.platform !== 'darwin' || process.arch !== 'arm64') {
      return;
    }
    void this.#check();
    setInterval(() => void this.#check(), POLL_INTERVAL);
  }

  async #check() {
    if (this.#busy || !isCheckDue(this.#lastCheck, Date.now())) {
      return;
    }
    this.#busy = true;
    try {
      const release = await fetchLatestRelease(fetch);
      this.#lastCheck = new Date().toISOString();
      this.#onCheck();
      if (isNewer(release.version, app.getVersion())) {
        await offer(release);
      }
    } catch (error) {
      // オフラインのときなどに、毎回ダイアログを出さない
      console.error(error);
    } finally {
      this.#busy = false;
    }
  }
}

// 新しい版があることを知らせ、更新するかを聞く
async function offer(release: Release) {
  const bundle = bundleOf(app.getPath('exe'));
  const replaceable = canReplace(bundle);
  const {response} = await dialog.showMessageBox({
    type: 'info',
    message: `markit ${release.version} が公開されています。`,
    detail: `今のバージョンは ${app.getVersion()} です。\n` + (replaceable
      ? '「更新」を押すとダウンロードし、終わると自動で再起動します。付箋はそのまま残ります。'
      : '今の場所にある markit は自動で更新できないので、ダウンロードして「アプリケーション」フォルダに入れてください。'),
    buttons: [replaceable ? '更新' : 'ダウンロードページを開く', 'あとで'],
    defaultId: 0,
    cancelId: 1
  });
  if (response !== 0) {
    return;
  }
  if (!replaceable) {
    await shell.openExternal(RELEASES_URL);
    return;
  }

  try {
    await install(release, bundle);
  } catch (error) {
    console.error(error);
    await showFailure(error);
    return;
  }
  app.relaunch();
  app.quit();
}

async function install(release: Release, bundle: string) {
  const folder = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'markit-update-'));
  try {
    const dmg = path.join(folder, 'markit.dmg');
    await downloadDmg(fetch, release, dmg);
    await installDmg(dmg, bundle, release.version, process.getSystemVersion());
  } finally {
    await fs.promises.rm(folder, {recursive: true, force: true});
  }
}

async function showFailure(error: unknown) {
  const {response} = await dialog.showMessageBox({
    type: 'warning',
    message: 'markit を更新できませんでした。',
    detail: `${error instanceof Error ? error.message : String(error)}\n\n今のバージョンはそのまま使えます。ダウンロードページから入れ直すこともできます。`,
    buttons: ['ダウンロードページを開く', '閉じる'],
    defaultId: 1,
    cancelId: 1
  });
  if (response === 0) {
    await shell.openExternal(RELEASES_URL);
  }
}

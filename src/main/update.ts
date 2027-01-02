import {execFile} from 'child_process';
import {createHash} from 'crypto';
import fs from 'fs';
import path from 'path';
import {promisify} from 'util';

// 新しい版の確認・ダウンロードと、macOS での入れ替え（Windows での入れ替えは update-win.ts）。
// アプリを起動せずにテストできるよう、Electron は使わない（updater.ts が使う）

const REPOSITORY = 'nakahashi/markit';
export const DMG_NAME = 'markit-mac-arm64.dmg';
export const ZIP_NAME = 'markit-win-x64.zip';
const APP_NAME = 'markit.app';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;

export const RELEASES_URL = `https://github.com/${REPOSITORY}/releases/latest`;

const CHECK_TIMEOUT = 30 * 1000;
const DOWNLOAD_TIMEOUT = 30 * 60 * 1000;
// ディスクを使い切らないよう、これより大きいファイルは受け取らない（今の dmg は約 90MB）
const MAX_ASSET_SIZE = 500 * 1024 * 1024;

const run = promisify(execFile);

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// 配布されている版
export interface Release {
  // 先頭の v を除いた番号
  version: string;
  // 配布しているファイルの名前（DMG_NAME か ZIP_NAME）
  asset: string;
  size: number;
  // ファイルの SHA-256（16 進数）
  sha256: string;
}

// 1.10.0 と 1.9.0 や、13.0 と 13.6.1 を、数字の区切りごとに比べる
export function isNewer(version: string, current: string): boolean {
  const [a, b] = [version, current].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return false;
}

// GitHub Releases の最新の版を調べる。assetName はダウンロードするファイルの名前
export async function fetchLatestRelease(fetch: Fetch, assetName: string): Promise<Release> {
  const response = await fetch(LATEST_RELEASE_URL, {
    headers: {Accept: 'application/vnd.github+json'},
    signal: AbortSignal.timeout(CHECK_TIMEOUT)
  });
  if (!response.ok) {
    throw new Error(`最新の版を確認できませんでした（HTTP ${response.status}）。`);
  }
  return parseRelease(await response.json(), assetName);
}

export function parseRelease(json: unknown, assetName: string): Release {
  const {tag_name: tag, assets} = json as {tag_name?: unknown; assets?: {name?: unknown; size?: unknown; digest?: unknown}[]};
  const version = /^v(\d+\.\d+\.\d+)$/.exec(String(tag))?.[1];
  const asset = Array.isArray(assets) ? assets.find(({name}) => name === assetName) : undefined;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(String(asset?.digest))?.[1];
  const size = asset?.size;
  if (!version || !sha256 || typeof size !== 'number' || size > MAX_ASSET_SIZE) {
    throw new Error('最新の版の情報を読み取れませんでした。');
  }
  return {version, asset: assetName, size, sha256};
}

// 配布しているファイルを file に保存する。大きさと SHA-256 がリリースの情報と違えば例外になる。
// 接続先は応答に書かれた URL を使わず、決まった場所から組み立てる
export async function downloadAsset(fetch: Fetch, {version, asset, size, sha256}: Release, file: string): Promise<void> {
  const response = await fetch(`https://github.com/${REPOSITORY}/releases/download/v${version}/${asset}`, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT)
  });
  if (!response.ok || !response.body) {
    throw new Error(`ダウンロードできませんでした（HTTP ${response.status}）。`);
  }

  const hash = createHash('sha256');
  let received = 0;
  const handle = await fs.promises.open(file, 'wx');
  try {
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > size) {
        break;
      }
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
  } finally {
    await handle.close();
  }
  if (received !== size || hash.digest('hex') !== sha256) {
    throw new Error('ダウンロードしたファイルが壊れています。');
  }
}

// 起動しているアプリのバンドル（〇〇.app）を、実行ファイルのパスから求める
export function bundleOf(execPath: string): string {
  return path.resolve(execPath, '../../..');
}

// バンドルを入れ替えられる場所にあるか。dmg から直接起動したときや、macOS が隔離した読み取り専用の場所から
// 起動しているとき（App Translocation）、書き込む権限がないときは入れ替えられない
export function canReplace(bundle: string): boolean {
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/')) {
    return false;
  }
  try {
    fs.accessSync(bundle, fs.constants.W_OK);
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// dmg の中のアプリを確かめて、bundle と入れ替える。失敗したときは元のアプリを残して例外になる
export async function installDmg(dmg: string, bundle: string, version: string, systemVersion: string): Promise<void> {
  // 同じボリュームの中なら名前の変更だけで一度に入れ替えられるので、アプリの隣に用意する
  const work = await fs.promises.mkdtemp(path.join(path.dirname(bundle), '.markit-update-'));
  try {
    const next = path.join(work, 'new.app');
    await copyFromDmg(dmg, path.join(work, 'mnt'), next);
    await verifyApp(next, bundle, version, systemVersion);

    const old = path.join(work, 'old.app');
    await fs.promises.rename(bundle, old);
    try {
      await fs.promises.rename(next, bundle);
    } catch (error) {
      await fs.promises.rename(old, bundle);
      throw error;
    }
  } finally {
    await cleanUp(work, bundle);
  }
}

async function copyFromDmg(dmg: string, mountPoint: string, dest: string) {
  await fs.promises.mkdir(mountPoint);
  try {
    await run('/usr/bin/hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mountPoint]);
  } catch (error) {
    await detachUnmounted(dmg);
    throw error;
  }
  try {
    await run('/usr/bin/ditto', [path.join(mountPoint, APP_NAME), dest]);
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mountPoint, '-force']);
  }
}

// attach は、マウントに失敗しても dmg をデバイスにつないだまま終わることがある。マウント先がないので、デバイスを探して外す。
// 外せなくても、attach の失敗のほうを伝えたいので記録だけする
async function detachUnmounted(dmg: string) {
  try {
    const {stdout} = await run('/usr/bin/hdiutil', ['info']);
    // dmg ごとに ==== で区切られ、image-path の行と、/dev/disk4 のようなデバイスの行（先頭がディスク全体）が並ぶ
    const image = stdout.split(/^=+$/m).find((text) => /^image-path\s*: (.*)$/m.exec(text)?.[1] === dmg);
    const device = image && /^\/dev\/disk\d+/m.exec(image)?.[0];
    if (device) {
      await run('/usr/bin/hdiutil', ['detach', device, '-force']);
    }
  } catch (error) {
    console.error(error);
  }
}

// 別のアプリや違う版、壊れたアプリ、この macOS で起動できないアプリに入れ替えないようにする
async function verifyApp(next: string, bundle: string, version: string, systemVersion: string) {
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
  if (await plistValue(next, 'CFBundleIdentifier') !== await plistValue(bundle, 'CFBundleIdentifier') ||
      await plistValue(next, 'CFBundleShortVersionString') !== version) {
    throw new Error('ダウンロードしたアプリが、更新する版と一致しません。');
  }
  const required = await plistValue(next, 'LSMinimumSystemVersion');
  if (isNewer(required, systemVersion)) {
    throw new Error(`新しい版を使うには、macOS ${required} 以降が必要です。`);
  }
}

async function plistValue(app: string, key: string): Promise<string> {
  const {stdout} = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents/Info.plist')]);
  return stdout.trim();
}

// 作業用のフォルダを消す。消せなくても、入れ替えの結果は変わらないので記録だけする。
// 元のアプリを戻せずに old.app だけが残っているときは、消すとアプリがなくなるので残す。
// Electron の fs は app.asar をフォルダとして扱い、バンドルを消せないので rm を使う
async function cleanUp(work: string, bundle: string) {
  if (!fs.existsSync(bundle)) {
    return;
  }
  try {
    // -x は、切り離せなかった dmg の中へ入らない指定
    await run('/bin/rm', ['-rfx', work]);
  } catch (error) {
    console.error(error);
  }
}

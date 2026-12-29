import {execFile, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {test, expect} from '@playwright/test';
import {bundleOf, canReplace, downloadDmg, fetchLatestRelease, installDmg, isCheckDue, isNewer, parseRelease} from '../src/main/update';

// アプリを起動せずに、更新の処理だけを確かめる。確認の時期とダイアログは app.spec.ts で確かめる

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const releaseJson = (asset: object = {}, tag = 'v1.2.3') => ({
  tag_name: tag,
  assets: [{name: 'markit-mac-arm64.dmg', size: 3, digest: `sha256:${sha256('dmg')}`, ...asset}]
});

test('前の確認から 1 日たったときと、前の確認の日時が使えないときに確認すること', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  expect(isCheckDue('2026-12-28T12:00:01Z', now)).toBe(false);
  expect(isCheckDue('2026-12-28T12:00:00Z', now)).toBe(true);
  expect(isCheckDue(undefined, now)).toBe(true);
  expect(isCheckDue('壊れた値', now)).toBe(true);
  expect(isCheckDue('2027-01-01T00:00:00Z', now)).toBe(true);
});

test('バージョンを文字ではなく数字として比べること', () => {
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('0.2.1', '0.2.1')).toBe(false);
  expect(isNewer('0.2.0', '0.2.1')).toBe(false);
  expect(isNewer('13.0', '13')).toBe(false);
});

test('リリースの情報を読み取り、ハッシュがないときや番号の形が違うときは使わないこと', () => {
  expect(parseRelease(releaseJson())).toEqual({version: '1.2.3', size: 3, sha256: sha256('dmg')});
  for (const json of [releaseJson({digest: null}), releaseJson({name: 'other.dmg'}), releaseJson({size: 1e12}), releaseJson({}, 'v1.2.3/../x'), {}]) {
    expect(() => parseRelease(json)).toThrow('読み取れません');
  }
});

test('確認に失敗したときは例外になること', async () => {
  await expect(fetchLatestRelease(async () => new Response('', {status: 403}))).rejects.toThrow('HTTP 403');
});

test('ダウンロードした dmg の大きさとハッシュが、リリースの情報と一致するかを確かめること', async () => {
  const testInfo = test.info();
  fs.mkdirSync(testInfo.outputDir, {recursive: true});
  const urls: string[] = [];
  const download = (body: string, name: string) => downloadDmg(async (url) => {
    urls.push(url);
    return new Response(body);
  }, parseRelease(releaseJson()), testInfo.outputPath(name));

  await download('dmg', 'ok.dmg');
  expect(fs.readFileSync(testInfo.outputPath('ok.dmg'), 'utf8')).toBe('dmg');
  expect(urls).toEqual(['https://github.com/nakahashi/markit/releases/download/v1.2.3/markit-mac-arm64.dmg']);
  await expect(download('DMG', 'changed.dmg')).rejects.toThrow('壊れています');
  await expect(download('dm', 'short.dmg')).rejects.toThrow('壊れています');
  await expect(download('dmg+', 'long.dmg')).rejects.toThrow('壊れています');
});

test('隔離された場所や、書き込めない場所のアプリは入れ替えないこと', async () => {
  const testInfo = test.info();
  const bundle = testInfo.outputPath('apps/markit.app');
  fs.mkdirSync(bundle, {recursive: true});
  expect(bundleOf(path.join(bundle, 'Contents/MacOS/markit'))).toBe(bundle);
  expect(canReplace(bundle)).toBe(true);
  expect(canReplace('/private/var/folders/x/AppTranslocation/y/d/markit.app')).toBe(false);
  fs.chmodSync(path.dirname(bundle), 0o555);
  try {
    expect(canReplace(bundle)).toBe(false);
  } finally {
    fs.chmodSync(path.dirname(bundle), 0o755);
  }
});

test.describe('dmg のアプリとの入れ替え', () => {
  test.skip(process.platform !== 'darwin', 'macOS のコマンドを使うため');

  // 署名した小さなアプリを作る
  const makeApp = (app: string, version: string, {id = 'com.electron.markit', minimum = '13.0'} = {}) => {
    fs.mkdirSync(path.join(app, 'Contents/MacOS'), {recursive: true});
    fs.copyFileSync('/usr/bin/true', path.join(app, 'Contents/MacOS/markit'));
    fs.writeFileSync(path.join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>markit</string>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>LSMinimumSystemVersion</key><string>${minimum}</string>
</dict></plist>`);
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], {stdio: 'ignore'});
  };
  const versionOf = (app: string) => /ShortVersionString<\/key><string>([^<]+)/.exec(fs.readFileSync(path.join(app, 'Contents/Info.plist'), 'utf8'))?.[1];

  // 0.2.1 のアプリを入れた場所に、change で変えた 0.3.0 のアプリの dmg で更新する
  const update = async (dir: string, options: {id?: string; minimum?: string} = {}, change: (app: string) => void = () => {}) => {
    const installed = path.join(dir, 'Applications/markit.app');
    const next = path.join(dir, 'dmg/markit.app');
    makeApp(installed, '0.2.1');
    makeApp(next, '0.3.0', options);
    change(next);
    const dmg = path.join(dir, 'markit.dmg');
    await promisify(execFile)('/usr/bin/hdiutil', ['create', '-srcfolder', path.dirname(next), '-format', 'UDZO', dmg]);
    const error = await installDmg(dmg, installed, '0.3.0', '15.0').then(() => null, (reason: unknown) => String(reason));
    // 作業用のフォルダを残さない
    expect(fs.readdirSync(path.dirname(installed))).toEqual(['markit.app']);
    return {error, version: versionOf(installed)};
  };

  test('新しい版に入れ替え、作業用のファイルを残さないこと', async () => {
    const testInfo = test.info();
    expect(await update(testInfo.outputPath())).toEqual({error: null, version: '0.3.0'});
  });

  test('別のアプリ、壊れたアプリ、この macOS で動かないアプリには入れ替えないこと', async () => {
    const testInfo = test.info();
    // dmg を作るのに時間がかかるので、同時に進める
    const [other, tampered, tooNew] = await Promise.all([
      update(testInfo.outputPath('other'), {id: 'com.example.other'}),
      update(testInfo.outputPath('tampered'), {}, (app) => fs.appendFileSync(path.join(app, 'Contents/Info.plist'), '\n')),
      update(testInfo.outputPath('too-new'), {minimum: '16.0'})
    ]);
    expect(other).toEqual({error: expect.stringContaining('一致しません'), version: '0.2.1'});
    expect(tampered).toEqual({error: expect.stringContaining('codesign'), version: '0.2.1'});
    expect(tooNew).toEqual({error: expect.stringContaining('macOS 16.0 以降が必要'), version: '0.2.1'});
  });
});

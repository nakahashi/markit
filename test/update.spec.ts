import {execFileSync, spawn, type ChildProcess} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test, expect} from '@playwright/test';
import {bundleOf, canReplace, DMG_NAME, downloadAsset, fetchLatestRelease, installDmg, isNewer, parseRelease, ZIP_NAME} from '../src/main/update';
import {canReplaceFolder, finishUpdate, folderOf, installZip} from '../src/main/update-win';

// アプリを起動せずに、更新の処理だけを確かめる。メニューとダイアログは app.spec.ts で確かめる

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const releaseJson = (asset: object = {}, tag = 'v1.2.3') => ({
  tag_name: tag,
  assets: [
    {name: 'markit-mac-arm64.dmg', size: 3, digest: `sha256:${sha256('dmg')}`, ...asset},
    {name: 'markit-win-x64.zip', size: 4, digest: `sha256:${sha256('zip!')}`}
  ]
});

test('バージョンを文字ではなく数字として比べること', () => {
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('0.2.1', '0.2.1')).toBe(false);
  expect(isNewer('0.2.0', '0.2.1')).toBe(false);
  expect(isNewer('13.0', '13')).toBe(false);
});

test('リリースの情報を読み取り、ハッシュがないときや番号の形が違うときは使わないこと', () => {
  expect(parseRelease(releaseJson(), DMG_NAME)).toEqual({version: '1.2.3', asset: 'markit-mac-arm64.dmg', size: 3, sha256: sha256('dmg')});
  expect(parseRelease(releaseJson(), ZIP_NAME)).toEqual({version: '1.2.3', asset: 'markit-win-x64.zip', size: 4, sha256: sha256('zip!')});
  for (const json of [releaseJson({digest: null}), releaseJson({name: 'other.dmg'}), releaseJson({size: 1e12}), releaseJson({}, 'v1.2.3/../x'), {}]) {
    expect(() => parseRelease(json, DMG_NAME)).toThrow('読み取れません');
  }
});

test('確認に失敗したときは例外になること', async () => {
  await expect(fetchLatestRelease(async () => new Response('', {status: 403}), DMG_NAME)).rejects.toThrow('HTTP 403');
});

test('ダウンロードしたファイルの大きさとハッシュが、リリースの情報と一致するかを確かめること', async () => {
  const testInfo = test.info();
  fs.mkdirSync(testInfo.outputDir, {recursive: true});
  const urls: string[] = [];
  const download = (body: string, name: string, asset = DMG_NAME) => downloadAsset(async (url) => {
    urls.push(url);
    return new Response(body);
  }, parseRelease(releaseJson(), asset), testInfo.outputPath(name));

  await download('dmg', 'ok.dmg');
  expect(fs.readFileSync(testInfo.outputPath('ok.dmg'), 'utf8')).toBe('dmg');
  expect(urls).toEqual(['https://github.com/nakahashi/markit/releases/download/v1.2.3/markit-mac-arm64.dmg']);
  await download('zip!', 'ok.zip', ZIP_NAME);
  expect(urls[1]).toBe('https://github.com/nakahashi/markit/releases/download/v1.2.3/markit-win-x64.zip');
  await expect(download('ZIP!', 'changed.zip', ZIP_NAME)).rejects.toThrow('壊れています');
  await expect(download('DMG', 'changed.dmg')).rejects.toThrow('壊れています');
  await expect(download('dm', 'short.dmg')).rejects.toThrow('壊れています');
  await expect(download('dmg+', 'long.dmg')).rejects.toThrow('壊れています');
});

test('隔離された場所や、書き込めない場所のアプリは入れ替えないこと', async () => {
  test.skip(process.platform === 'win32', 'macOS のアプリの入れ替えの判定で、chmod も使うため');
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

  const hdiutil = (...args: string[]) => execFileSync('/usr/bin/hdiutil', args, {encoding: 'utf8'});

  // 0.2.1 のアプリを入れた場所に、change で変えた 0.3.0 のアプリの dmg で更新する。beforeInstall は更新の直前に呼ぶ
  const update = async (dir: string, options: {id?: string; minimum?: string} = {}, change: (app: string) => void = () => {},
    beforeInstall: (dmg: string) => void = () => {}) => {
    const installed = path.join(dir, 'Applications/markit.app');
    const next = path.join(dir, 'dmg/markit.app');
    makeApp(installed, '0.2.1');
    makeApp(next, '0.3.0', options);
    change(next);
    // dmg の代わりに、同じように attach できる UDF のイメージを使う。dmg を作る hdiutil create は、中でディスクをつなぐので
    // 数秒かかり、macOS の資源不足で失敗することもある。makehybrid はファイルを書くだけで済む（-hfs は署名の検証に通らない）
    const dmg = path.join(dir, 'markit.iso');
    hdiutil('makehybrid', '-quiet', '-udf', '-o', dmg, path.dirname(next));
    beforeInstall(dmg);
    const error = await installDmg(dmg, installed, '0.3.0', '15.0').then(() => null, (reason: unknown) => String(reason));
    // 作業用のフォルダを残さない
    expect(fs.readdirSync(path.dirname(installed))).toEqual(['markit.app']);
    // dmg をつないだままにしない
    expect(hdiutil('info')).not.toContain(dmg);
    return {error, version: versionOf(installed)};
  };

  test('新しい版に入れ替え、作業用のファイルを残さないこと', async () => {
    const testInfo = test.info();
    expect(await update(testInfo.outputPath())).toEqual({error: null, version: '0.3.0'});
  });

  test('別のアプリ、壊れたアプリ、この macOS で動かないアプリには入れ替えないこと', async () => {
    const testInfo = test.info();
    // 同時につなぐと、macOS の資源不足で attach が失敗することがあるので、1 つずつ進める
    const other = await update(testInfo.outputPath('other'), {id: 'com.example.other'});
    const tampered = await update(testInfo.outputPath('tampered'), {}, (app) => fs.appendFileSync(path.join(app, 'Contents/Info.plist'), '\n'));
    const tooNew = await update(testInfo.outputPath('too-new'), {minimum: '16.0'});
    expect(other).toEqual({error: expect.stringContaining('一致しません'), version: '0.2.1'});
    expect(tampered).toEqual({error: expect.stringContaining('codesign'), version: '0.2.1'});
    expect(tooNew).toEqual({error: expect.stringContaining('macOS 16.0 以降が必要'), version: '0.2.1'});
  });

  test('dmg をマウントできなかったときは、元のアプリを残し、dmg の接続も外すこと', async () => {
    const testInfo = test.info();
    // マウントせずにつないでおくと、attach が必ず失敗し、デバイスだけが残った状態になる
    const result = await update(testInfo.outputPath(), {}, undefined, (dmg) => hdiutil('attach', dmg, '-nomount'));
    expect(result).toEqual({error: expect.stringContaining('hdiutil attach'), version: '0.2.1'});
  });
});

// フォルダと、その中のファイルの一覧を作る
const writeFileList = (folder: string) => {
  const list = path.join(folder, 'resources/markit-files.txt');
  fs.mkdirSync(path.dirname(list), {recursive: true});
  fs.writeFileSync(list, '');
  const entries = fs.readdirSync(folder, {recursive: true}).map((entry) => String(entry).replaceAll('\\', '/'));
  fs.writeFileSync(list, `${entries.join('\n')}\n`);
};

test('markit 以外のファイルがあるフォルダや、書き込めないフォルダは入れ替えないこと', () => {
  const testInfo = test.info();
  const folder = testInfo.outputPath('apps/markit');
  fs.mkdirSync(path.join(folder, 'locales'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'markit.exe'), '');
  fs.writeFileSync(path.join(folder, 'locales/ja.pak'), '');
  expect(folderOf(path.join(folder, 'markit.exe'))).toBe(fs.realpathSync(folder));

  // 一覧がなければ、markit のファイルだけかが分からない
  expect(canReplaceFolder(folder)).toBe(false);
  writeFileList(folder);
  expect(canReplaceFolder(folder)).toBe(true);
  // 書き込めるかを確かめたときのものを残さない
  expect(fs.readdirSync(path.dirname(folder))).toEqual(['markit']);
  expect(fs.readdirSync(folder).toSorted()).toEqual(['locales', 'markit.exe', 'resources']);

  for (const other of ['memo.txt', 'locales/memo.txt']) {
    fs.writeFileSync(path.join(folder, other), 'memo');
    expect(canReplaceFolder(folder)).toBe(false);
    expect(fs.readFileSync(path.join(folder, other), 'utf8')).toBe('memo');
    fs.rmSync(path.join(folder, other));
  }
  fs.mkdirSync(path.join(folder, 'photos'));
  expect(canReplaceFolder(folder)).toBe(false);
  fs.rmdirSync(path.join(folder, 'photos'));
  expect(canReplaceFolder(folder)).toBe(true);

  // Windows では chmod でフォルダに書き込めなくすることができない
  if (process.platform !== 'win32') {
    for (const place of [folder, path.dirname(folder)]) {
      fs.chmodSync(place, 0o555);
      try {
        expect(canReplaceFolder(folder)).toBe(false);
      } finally {
        fs.chmodSync(place, 0o755);
      }
    }
  }
});

test('更新の記録がないときや、作業用のフォルダでないものが書かれているときは、何も消さないこと', async () => {
  const testInfo = test.info();
  const record = testInfo.outputPath('update.json');
  const folder = testInfo.outputPath('markit');
  const other = testInfo.outputPath('documents');
  fs.mkdirSync(folder, {recursive: true});
  fs.mkdirSync(other);
  expect(await finishUpdate(record, '0.2.1', path.join(folder, 'markit.exe'))).toBeNull();
  for (const content of ['{', 'null', JSON.stringify({work: other, folder, version: '0.3.0'})]) {
    fs.writeFileSync(record, content);
    // oxlint-disable-next-line no-await-in-loop -- 同じファイルを書き換えながら、1 つずつ確かめる
    expect(await finishUpdate(record, '0.2.1', path.join(folder, 'markit.exe'))).toBeNull();
  }
  expect(fs.existsSync(other)).toBe(true);
});

test.describe('Windows のフォルダの入れ替え', () => {
  test.skip(process.platform !== 'win32', 'Windows のコマンドを使うため');

  const system = path.join(process.env.SystemRoot ?? '', 'System32');
  let base: string;

  // 起動すると、バージョンと場所をログに書いて終わる markit.exe を作る。wait を渡すと、終わらされるまで動き続ける
  const compile = (name: string, product: string, version: string) => {
    const source = `
using System;
using System.IO;
using System.Reflection;
[assembly: AssemblyProduct("${product}")]
[assembly: AssemblyInformationalVersion("${version}")]
static class Program {
  static void Main(string[] args) {
    if (args.Length > 0) { System.Threading.Thread.Sleep(120000); return; }
    File.AppendAllText(Environment.GetEnvironmentVariable("MARKIT_TEST_LOG"), "${version} " + Assembly.GetExecutingAssembly().Location + "\\n");
  }
}`;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'));
    execFileSync(path.join(system, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
      '$ErrorActionPreference = \'Stop\'; Add-Type -TypeDefinition $env:SOURCE -OutputAssembly $env:OUTPUT -OutputType WindowsApplication'
    ], {env: {...env, SOURCE: source, OUTPUT: path.join(base, name)}});
  };

  test.beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'markit-test-'));
    compile('old.exe', 'markit', '0.2.1');
    compile('new.exe', 'markit', '0.3.0');
    compile('other.exe', 'other', '0.3.0');
  });
  test.afterAll(() => {
    fs.rmSync(base, {recursive: true, force: true});
  });

  const makeFolder = (folder: string, exe: string) => {
    fs.mkdirSync(path.join(folder, 'locales'), {recursive: true});
    fs.copyFileSync(path.join(base, exe), path.join(folder, 'markit.exe'));
    fs.writeFileSync(path.join(folder, 'locales/ja.pak'), exe);
    writeFileList(folder);
  };

  // 0.2.1 を入れて動かし、next の zip で 0.3.0 への更新を用意する。exit() で、動いている markit を終わらせる
  const prepare = async (next = 'new.exe', timeout = 30_000) => {
    const testInfo = test.info();
    // コマンドの区切りや変数として読まれうる記号と、空白・日本語を入れる
    const parent = testInfo.outputPath("it's & 100% %TEMP% $(exit) [付箋] ;");
    const folder = path.join(parent, 'markit');
    makeFolder(folder, 'old.exe');
    const source = testInfo.outputPath('zip/markit-win32-x64');
    makeFolder(source, next);
    const zip = testInfo.outputPath('zip/markit.zip');
    execFileSync(path.join(system, 'tar.exe'), ['-a', '-c', '-f', 'markit.zip', 'markit-win32-x64'], {cwd: path.dirname(source)});

    const log = testInfo.outputPath('log.txt');
    fs.writeFileSync(log, '');
    process.env.MARKIT_TEST_LOG = log;
    const running = spawn(path.join(folder, 'markit.exe'), ['wait'], {cwd: system, stdio: 'ignore'});
    await new Promise((resolve, reject) => {
      running.once('spawn', resolve);
      running.once('error', reject);
    });
    const recordFile = testInfo.outputPath('update.json');
    const error = await installZip({
      download: (file) => fs.promises.copyFile(zip, file),
      folder,
      version: '0.3.0',
      recordFile,
      pid: running.pid ?? 0,
      timeout
    }).then(() => null, (reason: unknown) => String(reason));
    const work = () => fs.readdirSync(parent).filter((name) => name !== 'markit').map((name) => path.join(parent, name));
    return {
      error, folder, recordFile, work,
      exit: () => exit(running),
      // 入れ替えた後（か、元に戻した後）に起動した markit の、バージョンと場所
      launched: () => fs.readFileSync(log, 'utf8').trim(),
      content: () => fs.readFileSync(path.join(folder, 'locales/ja.pak'), 'utf8'),
      finish: (version: string) => finishUpdate(recordFile, version, path.join(folder, 'markit.exe'))
    };
  };
  const exit = async (child: ChildProcess) => {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
  };

  test('markit が終了したら新しい版に入れ替えて起動し、作業用のファイルを残さないこと', async () => {
    const update = await prepare();
    expect(update.error).toBeNull();
    // 終了するまでは入れ替えない
    expect(update.content()).toBe('old.exe');
    await update.exit();
    await expect.poll(update.launched, {timeout: 30_000}).toBe(`0.3.0 ${path.join(update.folder, 'markit.exe')}`);
    expect(update.content()).toBe('new.exe');
    expect(await update.finish('0.3.0')).toBeNull();
    expect(update.work()).toEqual([]);
    expect(fs.existsSync(update.recordFile)).toBe(false);
  });

  test('製品名が違うときは入れ替えず、作業用のファイルも残さないこと', async () => {
    const update = await prepare('other.exe');
    await update.exit();
    expect(update.error).toContain('一致しません');
    expect(update.content()).toBe('old.exe');
    expect(update.work()).toEqual([]);
    expect(fs.existsSync(update.recordFile)).toBe(false);
  });

  test('バージョンが違うときは入れ替えないこと', async () => {
    const update = await prepare('old.exe');
    await update.exit();
    expect(update.error).toContain('一致しません');
    expect(update.work()).toEqual([]);
  });

  test('途中で失敗したときは元の版に戻して起動し、理由を知らせて片付けること', async () => {
    const update = await prepare('new.exe', 3000);
    expect(update.error).toBeNull();
    // 元のフォルダを退避した後に失敗するよう、新しい版をなくしておく
    fs.rmSync(path.join(update.work()[0], 'new/markit-win32-x64'), {recursive: true});
    await update.exit();
    await expect.poll(update.launched, {timeout: 30_000}).toBe(`0.2.1 ${path.join(update.folder, 'markit.exe')}`);
    expect(update.content()).toBe('old.exe');
    expect(await update.finish('0.2.1')).toBeTruthy();
    expect(update.work()).toEqual([]);
    // 知らせるのは 1 回だけ
    expect(await update.finish('0.2.1')).toBeNull();
  });

  test('ファイルが使用中のままなら、元の版を起動して理由を知らせること', async () => {
    const update = await prepare('new.exe', 3000);
    // exe が動いているだけではフォルダの名前を変えられるので、本物の markit が app.asar を開いているように、中のファイルを開いておく
    const opened = fs.openSync(path.join(update.folder, 'locales/ja.pak'), 'r');
    try {
      await update.exit();
      await expect.poll(update.launched, {timeout: 30_000}).toBe(`0.2.1 ${path.join(update.folder, 'markit.exe')}`);
      expect(update.content()).toBe('old.exe');
      expect(await update.finish('0.2.1')).toBeTruthy();
    } finally {
      fs.closeSync(opened);
    }
  });

  test('終了の直前に置かれたほかのファイルを、消さずに残すこと', async () => {
    const update = await prepare();
    fs.writeFileSync(path.join(update.folder, 'メモ.txt'), 'memo');
    await update.exit();
    await expect.poll(update.launched, {timeout: 30_000}).toBe(`0.2.1 ${path.join(update.folder, 'markit.exe')}`);
    expect(fs.readFileSync(path.join(update.folder, 'メモ.txt'), 'utf8')).toBe('memo');
    expect(await update.finish('0.2.1')).toContain('ほかのファイルがあります');
  });
});

// 本物の配布版を入れ替える。zip を 2 つ作るので、e2e-win.yml の package だけで動かす
test('配布版の markit.exe を、次の版に入れ替えて起動すること', async () => {
  const {MARKIT_CURRENT_ZIP: current, MARKIT_NEXT_ZIP: next, MARKIT_NEXT_VERSION: version} = process.env;
  test.skip(!current || !next || !version, '配布用の zip が 2 つ要るため');
  test.setTimeout(180_000);
  const testInfo = test.info();
  const parent = testInfo.outputPath('配布版 & test');
  fs.mkdirSync(parent, {recursive: true});
  const system = path.join(process.env.SystemRoot ?? '', 'System32');
  // 日本語のパスを tar に渡さない
  fs.copyFileSync(current!, path.join(parent, 'current.zip'));
  execFileSync(path.join(system, 'tar.exe'), ['-x', '-f', 'current.zip'], {cwd: parent});
  fs.rmSync(path.join(parent, 'current.zip'));
  const folder = path.join(parent, 'markit-win32-x64');
  expect(canReplaceFolder(folder)).toBe(true);

  // markit.exe が動いている場所の一覧。画面の表示などを受け持つ子プロセスも含む
  const running = () => execFileSync(path.join(system, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Diagnostics.Process]::GetProcessesByName(\'markit\') | ForEach-Object { $_.MainModule.FileVersionInfo.ProductVersion + \' \' + $_.MainModule.FileName }'
  ], {encoding: 'utf8'}).split(/\r?\n/).filter(Boolean);
  const killAll = () => {
    try {
      execFileSync(path.join(system, 'taskkill.exe'), ['/F', '/T', '/IM', 'markit.exe'], {stdio: 'ignore'});
    } catch {
      // 動いていなければ失敗する
    }
  };

  const app = spawn(path.join(folder, 'markit.exe'), [], {cwd: system, stdio: 'ignore'});
  try {
    await expect.poll(() => running().length, {timeout: 30_000}).toBeGreaterThan(1);
    await installZip({
      download: (file) => fs.promises.copyFile(next!, file),
      folder,
      version: version!,
      recordFile: testInfo.outputPath('update.json'),
      pid: app.pid ?? 0
    });
    killAll();
    await expect.poll(running, {timeout: 90_000}).toContain(`${version} ${path.join(folder, 'markit.exe')}`);
    expect(fs.readdirSync(parent)).toEqual(['markit-win32-x64']);
    // 次の更新もできること
    expect(canReplaceFolder(folder)).toBe(true);
  } finally {
    killAll();
  }
});

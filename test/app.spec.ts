import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {Readable, Writable} from 'node:stream';
import electronPath from 'electron';
import type {ElectronApplication, Locator, Page, TestInfo} from '@playwright/test';
import {test, expect} from './fixtures';
import type {AppStatus} from '../src/shared/types';

const isMac = process.platform === 'darwin';
// 入力欄の先頭・末尾・行末へカーソルを動かすキー
const [TEXT_START, TEXT_END, LINE_END] = isMac
  ? ['Meta+ArrowUp', 'Meta+ArrowDown', 'Meta+ArrowRight'] : ['Control+Home', 'Control+End', 'End'];

// 付箋のウィンドウの数（Windows で付箋がないときに出るメニューのウィンドウは数えない）。
// 閉じている途中のウィンドウは、URL を読むと例外になるので先に除く
const windowCount = (app: ElectronApplication) =>
  app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().filter((w) =>
    !w.isDestroyed() && !w.webContents.isDestroyed() && !w.webContents.getURL().endsWith('/menu.html')).length);

// Windows で付箋がないときに出るメニューのウィンドウの状態。なければ null
const menuWindowState = (app: ElectronApplication) => app.evaluate(({BrowserWindow}) => {
  const window = BrowserWindow.getAllWindows().find((w) =>
    !w.isDestroyed() && !w.webContents.isDestroyed() && w.webContents.getURL().endsWith('/menu.html'));
  return window ? {visible: window.isVisible(), minimized: window.isMinimized()} : null;
});

// メインプロセスで、ブラウザで開こうとした URL を記録しておく場所
declare global {
  var openedUrls: string[] | undefined;
  // record-tray.cjs が覚えておく、トレイのメニュー
  var trayMenu: Electron.Menu | undefined;
}

// 実際にブラウザを開かないよう、開こうとした URL を記録するだけにする
const recordOpenExternal = (app: ElectronApplication) => app.evaluate(({shell}) => {
  globalThis.openedUrls = [];
  shell.openExternal = async (url: string) => {
    globalThis.openedUrls?.push(url);
  };
});
const openedUrls = (app: ElectronApplication) =>
  app.evaluate(() => globalThis.openedUrls ?? []);

test('起動して付箋の内容が表示されること', async ({post}) => {
  await expect(post.locator('#editor')).toHaveValue('hello');
});

test.describe('ウィンドウの名前', () => {
  test.use({initialPosts: {'post_0.txt': 'hello', 'memo.md': '# memo'}});

  test('付箋のファイル名にし、markit 付箋ではアプリの名前にすること', async ({app, post: _post}) => {
    await expect.poll(() => app.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()).toSorted())).toEqual(['markit', 'memo.md']);
  });
});

// 動いているアプリをもう一度起動し、2 つ目が終わるのを待って終了コードを返す
const launchSecond = async (appDir: string, userData: string) => {
  const second = spawn(electronPath as unknown as string, [
    '-r', path.join(__dirname, 'no-focus.cjs'), appDir, `--user-data-dir=${userData}`
  ], {stdio: 'ignore'});
  return await new Promise((resolve) => second.once('exit', resolve));
};

test('もう一度起動すると、2 つ目はすぐに終わり、開いている付箋を前に出すこと', async ({app, post: _post, appDir}, testInfo) => {
  test.skip(isMac, 'macOS では OS が 1 つしか起動しないため');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].minimize());
  await expect.poll(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(true);

  const userData = testInfo.outputPath('user-data');
  expect(await launchSecond(appDir, userData)).toBe(0);

  await expect.poll(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false);
  expect(await windowCount(app)).toBe(1);
  // 2 つ目が状態ファイルを書いていないこと（1 つ目は終了時に書く）
  expect(fs.existsSync(path.join(userData, 'status.json'))).toBe(false);
});

test.describe('タスクバーの右クリックメニューからの操作', () => {
  test.skip(isMac, 'macOS では引数を見ないため');

  const settingsOpen = (app: ElectronApplication) => app.evaluate(({BrowserWindow}) =>
    BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.webContents.getURL().endsWith('/settings.html')));

  const launchWith = (appDir: string, userData: string, ...args: string[]) => {
    const child = spawn(electronPath as unknown as string, [
      '-r', path.join(__dirname, 'no-focus.cjs'), appDir, `--user-data-dir=${userData}`, ...args
    ], {stdio: 'ignore'});
    return new Promise((resolve) => child.once('exit', resolve));
  };

  test('動いているときに「新しい付箋」を選ぶと、付箋が増えること', async ({app, post: _post, appDir}, testInfo) => {
    expect(await windowCount(app)).toBe(1);
    expect(await launchWith(appDir, testInfo.outputPath('user-data'), '--markit-task=new-post')).toBe(0);
    await expect.poll(() => windowCount(app)).toBe(2);
  });

  test('動いているときに「設定」を選ぶと、設定のウィンドウが開くこと', async ({app, post: _post, appDir, postsDir}, testInfo) => {
    expect(await settingsOpen(app)).toBe(false);
    expect(await launchWith(appDir, testInfo.outputPath('user-data'), '--markit-task=settings')).toBe(0);
    await expect.poll(() => settingsOpen(app)).toBe(true);
    // 付箋のウィンドウと設定のウィンドウで 2 枚。付箋は増えていない
    expect(await windowCount(app)).toBe(2);
    expect(fs.readdirSync(postsDir).filter((f) => f !== 'archive')).toEqual(['post_0.txt']);
  });

  test('動いているときに「終了」を選ぶと、終了すること', async ({launch, appDir}, testInfo) => {
    // app フィクスチャは終了後の後片付けで落ちるので、launch で起動する
    const app = await launch();
    await app.firstWindow();
    const closed = new Promise((resolve) => app.process().once('exit', resolve));
    expect(await launchWith(appDir, testInfo.outputPath('user-data'), '--markit-task=quit')).toBe(0);
    await closed;
  });

  test('決めた項目以外の引数では、普通にもう一度起動したときと同じ動きをすること', async ({app, post: _post, appDir}, testInfo) => {
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].minimize());
    await expect.poll(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(true);
    expect(await launchWith(appDir, testInfo.outputPath('user-data'), '--markit-task=unknown')).toBe(0);
    await expect.poll(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false);
    expect(await windowCount(app)).toBe(1);
  });

  test('動いていないときに「新しい付箋」を選ぶと、起動してから付箋が増えること', async ({launch: _launch, appDir, postsDir}, testInfo) => {
    const {_electron: electron} = await import('@playwright/test');
    const app = await electron.launch({
      args: ['-r', path.join(__dirname, 'no-focus.cjs'), appDir, `--user-data-dir=${testInfo.outputPath('user-data')}`, '--markit-task=new-post']
    });
    await expect.poll(() => windowCount(app)).toBe(2);
    expect(fs.readdirSync(postsDir).filter((f) => f !== 'archive').length).toBe(2);
    await app.close();
  });

  test('動いていないときに「設定」を選ぶと、起動してから設定のウィンドウが開くこと', async ({launch: _launch, appDir}, testInfo) => {
    const {_electron: electron} = await import('@playwright/test');
    const app = await electron.launch({
      args: ['-r', path.join(__dirname, 'no-focus.cjs'), appDir, `--user-data-dir=${testInfo.outputPath('user-data')}`, '--markit-task=settings']
    });
    await expect.poll(() => settingsOpen(app)).toBe(true);
    await app.close();
  });

  test('動いていないときに「終了」を選ぶと、付箋を表示せず、状態ファイルも書かないこと', async ({appDir, postsDir}, testInfo) => {
    const userData = testInfo.outputPath('user-data');
    expect(await launchWith(appDir, userData, '--markit-task=quit')).toBe(0);
    expect(fs.existsSync(path.join(userData, 'status.json'))).toBe(false);
    expect(fs.readdirSync(postsDir)).toEqual(['post_0.txt']);
  });
});

test.describe('付箋が無いとき', () => {
  test.use({initialPosts: {}});

  test('初めての起動では使い方の付箋を大きめに開き、片付けたら次回は作り直さないこと', async ({launch, postsDir}) => {
    let app = await launch();
    const guide = await app.firstWindow();
    await expect(guide.locator('.preview h1')).toHaveText('markit の使い方');
    await expect(guide.locator('.file-name')).toHaveText('使い方.md');
    expect(await sizes(app)).toEqual([[340, 280]]);
    // 内容がスクロールせずに収まること
    expect(await guide.locator('.preview').evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true);
    await guide.locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(0);
    await app.close();

    app = await launch();
    await app.evaluate(({app: electronApp}) => electronApp.whenReady());
    // Windows のメニューのウィンドウは、読み込むまで URL が空で付箋と区別できないので、0 になるまで待つ
    await expect.poll(() => windowCount(app)).toBe(0);
    expect(fs.readdirSync(postsDir)).toEqual(['archive']);
    await app.close();
  });

  test('以前から使っている人には、付箋がなくても使い方の付箋を作らないこと', async ({launch, postsDir}, testInfo) => {
    fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
    fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify({posts: {}}));
    const app = await launch();
    await app.evaluate(({app: electronApp}) => electronApp.whenReady());
    // Windows のメニューのウィンドウは、読み込むまで URL が空で付箋と区別できないので、0 になるまで待つ
    await expect.poll(() => windowCount(app)).toBe(0);
    expect(fs.readdirSync(postsDir)).toEqual([]);
    await app.close();
  });
});

test.describe('付箋がないときのメニューのウィンドウ', () => {
  test.skip(process.platform !== 'win32', 'タスクバーに残すのは Windows だけのため');

  const archivePost = (app: ElectronApplication) => app.evaluate(({ipcMain, BrowserWindow}) => {
    const postWindow = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('/menu.html'))!;
    ipcMain.emit('archive-post', {sender: postWindow.webContents});
  });

  test('最後の付箋をアーカイブすると、最小化した状態で用意すること', async ({app, post: _post, postsDir}) => {
    // 付箋があるあいだは出ない
    expect(await menuWindowState(app)).toBeNull();

    await archivePost(app);
    // 最後の付箋を片付けると、最小化した状態で用意する（最小化しているあいだ、isVisible() は false を返す）
    await expect.poll(() => menuWindowState(app)).toEqual({visible: false, minimized: true});
    expect(await windowCount(app)).toBe(0);
    expect(fs.readdirSync(postsDir)).toContain('archive');
  });

  test('もう一度起動すると、最小化したメニューのウィンドウを前に出すこと', async ({app, post: _post, appDir}, testInfo) => {
    await archivePost(app);
    await expect.poll(() => menuWindowState(app)).toEqual({visible: false, minimized: true});

    expect(await launchSecond(appDir, testInfo.outputPath('user-data'))).toBe(0);
    await expect.poll(() => menuWindowState(app)).toEqual({visible: true, minimized: false});
    expect(await windowCount(app)).toBe(0);
  });

  test.describe('付箋がないまま起動したとき', () => {
    test.use({initialPosts: {}});

    test('メニューのウィンドウを表示し、「新しい付箋」で消えること', async ({launch, postsDir}, testInfo) => {
      // 以前から使っている人の起動にして、使い方の付箋を作らせない
      fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
      fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify({posts: {}}));
      const app = await launch();
      await expect.poll(() => menuWindowState(app)).toEqual({visible: true, minimized: false});

      const menu = app.windows().find((page) => page.url().endsWith('/menu.html'))!;
      await menu.locator('#new-post').click();
      await expect.poll(() => windowCount(app)).toBe(1);
      await expect.poll(() => menuWindowState(app)).toBeNull();
      expect(fs.readdirSync(postsDir)).toEqual(['post_0.md']);
      await app.close();
    });
  });
});

test('初めての起動でも、付箋フォルダにファイルがあれば使い方の付箋を作らないこと', async ({app, post: _post, postsDir}) => {
  expect(await windowCount(app)).toBe(1);
  expect(fs.readdirSync(postsDir)).toEqual(['post_0.txt']);
});

test.describe('付箋になるファイルの判定', () => {
  test.use({initialPosts: {
    'snippet.rb': 'puts 1',
    'query.sql': 'select 1;',
    'Makefile': 'all:',
    'empty.txt': '',
    '.DS_Store': 'hidden',
    'binary.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]),
    'sjis.txt': Buffer.from([0x82, 0xa0]),
    'large.txt': 'a'.repeat(1024 * 1024 + 1)
  }});

  test('起動時はテキストファイルだけが付箋になること', async ({app}) => {
    await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(4);
    // 遅れて開くものがないこと
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await windowCount(app)).toBe(4);
  });

  test('起動中に追加されたファイルもテキストだけが付箋になること', async ({app, postsDir}) => {
    await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(4);

    fs.writeFileSync(path.join(postsDir, '.hidden'), 'x');
    fs.writeFileSync(path.join(postsDir, 'image.bin'), Buffer.from([0x00, 0x01, 0x02]));
    fs.writeFileSync(path.join(postsDir, 'note.md'), '# memo');

    await expect.poll(() => windowCount(app)).toBe(5);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await windowCount(app)).toBe(5);
  });
});

// ダイアログを出さずに、メッセージと詳細を記録する
const recordDialogs = (app: ElectronApplication) => app.evaluate(({dialog}) => {
  const dialogs: string[] = [];
  Reflect.set(globalThis, 'dialogs', dialogs);
  Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
    dialogs.push(`${options.message}\n${options.detail}`);
    return Promise.resolve({response: 0, checkboxChecked: false});
  }});
});
const recordedDialogs = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => Reflect.get(globalThis, 'dialogs'));

// メニューの「開けないファイル」の項目。なければ null
const unopenableLabel = (app: ElectronApplication) => app.evaluate(({Menu}) =>
  Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label.startsWith('開けないファイル'))?.label ?? null);

test.describe('付箋として開けないファイル', () => {
  test.use({initialPosts: {
    'memo.txt': 'memo',
    'large.txt': 'a'.repeat(1024 * 1024 + 1),
    'sjis.txt': Buffer.from([0x82, 0xa0]),
    // 画像などのバイナリは、大きくても数えない
    'photo.jpg': Buffer.alloc(1024 * 1024 + 1),
    'small.bin': Buffer.from([0x01, 0x00])
  }});

  test('メニューに件数を出して選ぶと名前と理由を見せ、直すと付箋として開くこと', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 2 件...');
    expect(await windowCount(app)).toBe(1);

    await recordDialogs(app);
    await app.evaluate(({Menu}) => {
      Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label.startsWith('開けないファイル'))?.click();
    });
    const dialogs = await recordedDialogs(app);
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]).toContain('large.txt: 1MB を超えています\nsjis.txt: 文字コードが UTF-8 ではありません\n\n');

    fs.writeFileSync(path.join(postsDir, 'sjis.txt'), 'あ');
    await expect.poll(() => windowCount(app)).toBe(2);
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 1 件...');

    fs.unlinkSync(path.join(postsDir, 'large.txt'));
    await expect.poll(() => unopenableLabel(app)).toBe(null);
    expect(await windowCount(app)).toBe(2);
  });

  test('起動中に追加されたファイルも数えること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 2 件...');
    fs.writeFileSync(path.join(postsDir, 'sjis2.txt'), Buffer.from([0x82, 0xa2]));
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 3 件...');
  });
});

test.describe('シンボリックリンク', () => {
  test('付箋フォルダの中へのリンクだけ付箋にし、外へのリンクは開けないファイルとして数えること', async ({launch, postsDir}, testInfo) => {
    const outside = testInfo.outputPath('outside.txt');
    fs.writeFileSync(outside, 'outside');
    fs.writeFileSync(testInfo.outputPath('outside.bin'), Buffer.from([0x00]));
    fs.mkdirSync(path.join(postsDir, 'sub'));
    fs.writeFileSync(path.join(postsDir, 'sub', 'inside.txt'), 'inside');
    fs.symlinkSync(path.join('sub', 'inside.txt'), path.join(postsDir, 'inside-link.txt'));
    fs.symlinkSync(outside, path.join(postsDir, 'outside-link.txt'));
    // バイナリや行き先のないリンクは数えない
    fs.symlinkSync(testInfo.outputPath('outside.bin'), path.join(postsDir, 'binary-link'));
    fs.symlinkSync(testInfo.outputPath('missing.txt'), path.join(postsDir, 'broken-link.txt'));

    const app = await launch();
    await app.firstWindow();
    // post_0.txt と inside-link.txt
    await expect.poll(() => windowCount(app)).toBe(2);
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 1 件...');

    // 起動中に追加されたリンクも同じ
    fs.symlinkSync(outside, path.join(postsDir, 'outside-link2.txt'));
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 2 件...');
    expect(await windowCount(app)).toBe(2);

    await recordDialogs(app);
    await app.evaluate(({Menu}) => {
      Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label.startsWith('開けないファイル'))?.click();
    });
    expect((await recordedDialogs(app))[0]).toContain('outside-link.txt: 付箋フォルダの外へのリンクです\n');
    await app.close();
  });
});

test.describe('開いた後に 1MB を超えたファイル', () => {
  const large = 'a'.repeat(1024 * 1024 + 1);
  test.use({initialPosts: {'memo.txt': 'memo', 'other.txt': 'other'}});

  const openMemo = async (app: ElectronApplication) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    let memo: Page | undefined;
    await expect.poll(async () => {
      const titles = await Promise.all(app.windows().map((page) => page.locator('.file-name').textContent()));
      memo = app.windows()[titles.indexOf('memo.txt')];
      return memo !== undefined;
    }).toBe(true);
    return memo!;
  };

  test('外で超えたら付箋を閉じて理由を知らせ、未保存の編集で上書きしないこと', async ({app, postsDir}) => {
    const memo = await openMemo(app);
    await recordDialogs(app);
    await memo.locator('#editor').fill('編集中');

    fs.writeFileSync(path.join(postsDir, 'memo.txt'), large);

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.readFileSync(path.join(postsDir, 'memo.txt'), 'utf8') === large).toBe(true);
    expect(await recordedDialogs(app)).toEqual([
      expect.stringMatching(/^「memo\.txt」が 1MB を超えたので、付箋を閉じました。\n[^]*保存していなかった編集は残っていません。$/)
    ]);
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 1 件...');

    // 1MB 以下に戻すと、また付箋として開くこと
    fs.writeFileSync(path.join(postsDir, 'memo.txt'), '戻した');
    await expect.poll(() => windowCount(app)).toBe(2);
    await expect.poll(() => unopenableLabel(app)).toBe(null);
  });

  test('変更に気づく前に保存しても、上書きしないこと', async ({app, postsDir}) => {
    await openMemo(app);

    // 監視の通知が割り込まないよう、メインプロセスで書き換えと保存を続けて行う
    await app.evaluate(({BrowserWindow, ipcMain}, {file, content}) => {
      process.getBuiltinModule('fs').writeFileSync(file, content);
      for (const {webContents} of BrowserWindow.getAllWindows()) {
        ipcMain.emit('post:save', {sender: webContents}, '編集中');
      }
    }, {file: path.join(postsDir, 'memo.txt'), content: large});

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.readFileSync(path.join(postsDir, 'memo.txt'), 'utf8') === large).toBe(true);
    // 大きくなっていない付箋には保存されること
    expect(fs.readFileSync(path.join(postsDir, 'other.txt'), 'utf8')).toBe('編集中');
  });

  test('付箋に入力して超えたときは、保存して付箋を閉じないこと', async ({app, postsDir}) => {
    const memo = await openMemo(app);
    await memo.locator('#editor').fill(large);
    await memo.locator('#editor').blur();

    await expect.poll(() => fs.statSync(path.join(postsDir, 'memo.txt')).size).toBe(large.length);
    // 自分で保存した変更の通知が届くのを待つ
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await windowCount(app)).toBe(2);
  });
});

test.describe('開いた後にシンボリックリンクに置き換わったファイル', () => {
  test.use({initialPosts: {'memo.txt': 'memo'}});

  // 監視に消えたと思われないよう、別の場所に作ったリンクで一度に置き換える
  const replaceWithLink = (target: string, file: string, temp: string) => {
    fs.symlinkSync(target, temp);
    fs.renameSync(temp, file);
  };

  test('外へのリンクなら付箋を閉じて理由を知らせ、外のファイルを読み書きしないこと', async ({app, post, postsDir}, testInfo) => {
    const outside = testInfo.outputPath('outside.txt');
    const file = path.join(postsDir, 'memo.txt');
    fs.writeFileSync(outside, 'outside');
    await expect(post.locator('#editor')).toHaveValue('memo');
    await recordDialogs(app);
    // 画面に送った内容を記録する
    await app.evaluate(({BrowserWindow}) => {
      const sent: unknown[] = [];
      Reflect.set(globalThis, 'sent', sent);
      const {webContents} = BrowserWindow.getAllWindows()[0];
      const send = webContents.send.bind(webContents);
      webContents.send = (channel: string, ...args: unknown[]) => {
        sent.push(channel, ...args);
        send(channel, ...args);
      };
    });
    await post.locator('#editor').fill('編集中');

    replaceWithLink(outside, file, testInfo.outputPath('link'));

    await expect.poll(() => windowCount(app)).toBe(0);
    expect(await app.evaluate(() => Reflect.get(globalThis, 'sent') as unknown[])).not.toContain('outside');
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside');
    expect(await recordedDialogs(app)).toEqual([
      expect.stringMatching(/^「memo\.txt」が付箋フォルダの外へのリンクに置き換わったので、付箋を閉じました。\n[^]*保存していなかった編集は残っていません。$/)
    ]);
    await expect.poll(() => unopenableLabel(app)).toBe('開けないファイル: 1 件...');

    // 普通のファイルに戻すと、また付箋として開くこと
    fs.unlinkSync(file);
    fs.writeFileSync(file, '戻した');
    await expect.poll(() => windowCount(app)).toBe(1);
    await expect.poll(() => unopenableLabel(app)).toBe(null);
  });

  test('変更に気づく前に保存しても、外のファイルを書き換えずに閉じること', async ({app, post, postsDir}, testInfo) => {
    const outside = testInfo.outputPath('outside.txt');
    fs.writeFileSync(outside, 'outside');
    await expect(post.locator('#editor')).toHaveValue('memo');
    await recordDialogs(app);

    // 監視の通知が割り込まないよう、メインプロセスで置き換えと保存を続けて行う
    await app.evaluate(({BrowserWindow, ipcMain}, {file, target}) => {
      const {unlinkSync, symlinkSync} = process.getBuiltinModule('fs');
      unlinkSync(file);
      symlinkSync(target, file);
      const {webContents} = BrowserWindow.getAllWindows()[0];
      ipcMain.emit('post:draft', {sender: webContents}, '編集中');
      ipcMain.emit('post:save', {sender: webContents}, '編集中');
    }, {file: path.join(postsDir, 'memo.txt'), target: outside});

    await expect.poll(() => windowCount(app)).toBe(0);
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside');
    expect(await recordedDialogs(app)).toEqual([
      expect.stringContaining('保存していなかった編集は残っていません。')
    ]);
  });

  test('変更に気づく前に終了しても、未保存の編集で外のファイルを書き換えないこと', async ({launch, postsDir}, testInfo) => {
    const outside = testInfo.outputPath('outside.txt');
    fs.writeFileSync(outside, 'outside');
    const app = await launch();
    await expect((await app.firstWindow()).locator('#editor')).toHaveValue('memo');

    const closed = app.waitForEvent('close');
    await app.evaluate(({app: electronApp, BrowserWindow, ipcMain}, {file, target}) => {
      const {unlinkSync, symlinkSync} = process.getBuiltinModule('fs');
      unlinkSync(file);
      symlinkSync(target, file);
      ipcMain.emit('post:draft', {sender: BrowserWindow.getAllWindows()[0].webContents}, '編集中');
      electronApp.quit();
    }, {file: path.join(postsDir, 'memo.txt'), target: outside});
    await closed;

    expect(fs.readFileSync(outside, 'utf8')).toBe('outside');
  });

  test('付箋フォルダの中へのリンクなら、閉じずにリンク先の内容を表示すること', async ({app, post, postsDir}, testInfo) => {
    fs.mkdirSync(path.join(postsDir, 'sub'));
    fs.writeFileSync(path.join(postsDir, 'sub', 'inside.txt'), 'inside');
    await expect(post.locator('#editor')).toHaveValue('memo');

    replaceWithLink(path.join('sub', 'inside.txt'), path.join(postsDir, 'memo.txt'), testInfo.outputPath('link'));

    await expect(post.locator('#editor')).toHaveValue('inside');
    expect(await windowCount(app)).toBe(1);
  });
});

test.describe('JavaScript のオブジェクトが元から持つ名前のファイル', () => {
  // ['__proto__'] と書かないと、キーではなくプロトタイプの指定になる
  test.use({initialPosts: {constructor: 'a', toString: 'b', ['__proto__']: 'c', 'memo.txt': 'd'}});

  test('ほかのファイルと同じように付箋になり、起動中に追加したファイルも開くこと', async ({app, post, postsDir}) => {
    // フォルダの監視が始まる前に書くと追加とみなされないので、画面の読み込みを待つ
    await expect(post.locator('#editor')).not.toHaveValue('');
    await expect.poll(() => windowCount(app)).toBe(4);
    fs.writeFileSync(path.join(postsDir, 'valueOf'), 'e');
    await expect.poll(() => windowCount(app)).toBe(5);
  });

  test('位置とサイズを次回の起動に引き継ぐこと', async ({launch}) => {
    const allSizes = (app: ElectronApplication) => app.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().map((window) => window.getSize()));

    let app = await launch();
    await expect.poll(() => windowCount(app)).toBe(4);
    await app.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().forEach((window) => window.setSize(310, 260)));
    // 拡大率が 100% 以外の Windows では setSize() の時点で 1px ずれるので、閉じる前に測った値と比べる
    await expect.poll(async () => (await allSizes(app))
      .every(([w, h]) => Math.abs(w - 310) <= 3 && Math.abs(h - 260) <= 3)).toBe(true);
    const expected = await allSizes(app);
    await app.close();

    app = await launch();
    await expect.poll(() => allSizes(app)).toEqual(expected);
    await app.close();
  });
});

test('markit 付箋のヘッダーにはファイル名を表示せず、マークだけを表示すること', async ({post}) => {
  await expect(post.locator('.file-name')).toHaveText('');
  // post_0.txt なのでテキストのマークを出す
  await expect(post.locator('.text-icon')).toBeVisible();
  await expect(post.locator('.markdown-icon')).toHaveCount(0);
});

test.describe('外から置いたファイルの付箋', () => {
  test.use({initialPosts: {'memo.md': 'memo'}});

  test('ヘッダーにファイル名を表示すること', async ({post}) => {
    await expect(post.locator('.file-name')).toHaveText('memo.md');
  });

  test('Markdown のファイルならファイル名の前に Markdown マークを表示すること', async ({post}) => {
    await expect(post.locator('.markdown-icon')).toBeVisible();
    await expect(post.locator('.text-icon')).toHaveCount(0);
  });
});

test.describe('Markdown のプレビュー', () => {
  test.use({initialPosts: {'memo.md': '# 見出し\n\n本文'}});

  test('編集していないあいだはプレビューを表示し、見出しを大きくしすぎないこと', async ({post}) => {
    const preview = post.locator('.preview');
    await expect(preview.locator('h1')).toHaveText('見出し');
    await expect(post.locator('#editor')).toBeHidden();

    const size = (selector: string) => preview.locator(selector).evaluate((el) =>
      parseFloat(el.ownerDocument.defaultView?.getComputedStyle(el).fontSize ?? ''));
    expect(await size('h1')).toBeLessThanOrEqual(await size('p') * 1.25);
  });

  test('クリックすると編集に戻り、フォーカスを外すと保存してプレビューに戻ること', async ({post, postsDir}) => {
    await post.locator('.preview p').click();
    const editor = post.locator('#editor');
    await expect(editor).toBeFocused();
    await expect(post.locator('.preview')).toHaveCount(0);

    await editor.fill('## 変えた');
    await editor.blur();

    await expect(post.locator('.preview h2')).toHaveText('変えた');
    await expect.poll(() => fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe('## 変えた');
  });

  test('内容を空にすると、フォーカスを外しても入力欄のままであること', async ({post}) => {
    await post.locator('.preview p').click();
    const editor = post.locator('#editor');
    await editor.fill('');
    await editor.blur();

    await expect(editor).toBeVisible();
    await expect(post.locator('.preview')).toHaveCount(0);
  });

  test('内容が空の付箋で入力しはじめても、フォーカスが外れずに入力を続けられること', async ({post, postsDir}) => {
    fs.writeFileSync(path.join(postsDir, 'memo.md'), '');
    const editor = post.locator('#editor');
    await expect(post.locator('.preview')).toHaveCount(0);
    await editor.click();

    await post.keyboard.type('# 見出し');

    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('# 見出し');
    await expect(post.locator('.preview')).toHaveCount(0);
  });

  test('外でファイルを書き換えると、プレビューを描き直すこと', async ({post, postsDir}) => {
    await expect(post.locator('.preview h1')).toBeVisible();
    fs.writeFileSync(path.join(postsDir, 'memo.md'), '- 外で書いた');

    await expect(post.locator('.preview li')).toHaveText('外で書いた');
  });
});

test.describe('キーでの編集とプレビューの切り替え', () => {
  test.use({initialPosts: {'memo.md': 'abcdef'}});

  test('Esc で保存してプレビューになり、Enter かスペースで、文字を入れずに元のカーソルの位置へ戻ること', async ({post, postsDir}) => {
    const editor = post.locator('#editor');
    const preview = post.locator('.preview');
    // 一度も編集していないプレビューでも使える
    await expect(preview).toBeVisible();
    await post.keyboard.press('Enter');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('abcdef');

    await editor.fill('123456');
    await editor.evaluate((el: {setSelectionRange: (start: number, end: number) => void}) => el.setSelectionRange(3, 3));
    for (const key of ['Enter', 'Space']) {
      await post.keyboard.press('Escape');
      await expect(preview).toHaveText('123456');
      await expect.poll(() => fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe('123456');

      // 押したままにして、キーの繰り返しが届いても入力しない
      await post.keyboard.down(key);
      await expect(editor).toBeFocused();
      await post.keyboard.down(key);
      await post.keyboard.up(key);
      await expect(editor).toHaveValue('123456');
      expect(await editor.evaluate((el: {selectionStart: number; selectionEnd: number}) => [el.selectionStart, el.selectionEnd])).toEqual([3, 3]);
    }
    // 戻ったあとは、普通に入力できる
    await post.keyboard.press('Enter');
    await expect(editor).toHaveValue('123\n456');
  });

  test('修飾キーと一緒に押したときは、編集に戻らないこと', async ({post}) => {
    await expect(post.locator('.preview')).toBeVisible();
    for (const modifier of ['Shift', 'Alt', 'Control', 'Meta']) {
      await post.keyboard.press(`${modifier}+Enter`);
      // Control や Meta とスペースは、OS の入力の切り替えなどに使われるので押さない
      if (modifier === 'Shift') {
        await post.keyboard.press(`${modifier}+Space`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(post.locator('.preview')).toBeVisible();
  });

  test('変換中の Esc では、プレビューにしないこと', async ({post}) => {
    await post.locator('.preview').click();
    const editor = post.locator('#editor');
    await expect(editor).toBeFocused();
    await editor.dispatchEvent('keydown', {key: 'Escape', isComposing: true});
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(editor).toBeFocused();
    await expect(post.locator('.preview')).toHaveCount(0);
  });

  test('内容が空のときは、Esc を押しても入力を続けられること', async ({post}) => {
    await post.locator('.preview').click();
    const editor = post.locator('#editor');
    await editor.fill('');
    await post.keyboard.press('Escape');
    await expect(editor).toBeFocused();
    await post.keyboard.type('x');
    await expect(editor).toHaveValue('x');
  });

  test.describe('リンクやチェックボックスにフォーカスがあるとき', () => {
    test.use({initialPosts: {'memo.md': '[web](https://example.com/)\n\n- [ ] やること'}});

    test('Enter でリンクを開き、スペースでチェックを切り替え、どちらも編集に戻らないこと', async ({app, post, postsDir}) => {
      await recordOpenExternal(app);
      await post.locator('.preview a').focus();
      await post.keyboard.press('Enter');
      await expect.poll(() => openedUrls(app)).toEqual(['https://example.com/']);

      const checkbox = post.locator('.preview input[type="checkbox"]');
      await checkbox.focus();
      await post.keyboard.press('Space');
      await expect(checkbox).toBeChecked();
      // 描き直してもフォーカスが残り、続けて切り替えられる
      await expect(checkbox).toBeFocused();
      await post.keyboard.press('Space');
      await expect(checkbox).not.toBeChecked();
      await expect.poll(() => fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toContain('- [ ] やること');
      await expect(post.locator('.preview')).toBeVisible();
    });
  });
});

// 画面で見える行ごとの文字。HTML の中の改行文字ではなく、文字が表示された高さで行を分ける
const visibleLines = (locator: Locator) => locator.evaluate((el) => {
  const lines: {top: number; text: string}[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const range = el.ownerDocument.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    for (let i = 0; i < text.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getBoundingClientRect();
      if (text[i].trim() === '' || rect.height === 0) {
        continue;
      }
      const last = lines.at(-1);
      if (last && Math.abs(last.top - rect.top) < rect.height / 2) {
        last.text += text[i];
      } else {
        lines.push({top: rect.top, text: text[i]});
      }
    }
  }
  return lines.map((line) => line.text);
});

test.describe('Markdown のプレビューの改行', () => {
  const content = '一\n二\n\n- 三\n  四\n- 五\n\n> 六\n> 七';
  const crlf = '一\r\n二\r\n\r\n- [ ] 三\r\n  四\r\n- [ ] 五\r\n  六\r\n';
  test.use({initialPosts: {'memo.md': content}});

  test('段落・リスト・引用の中の 1 つだけの改行で行を分け、ファイルは変えないこと', async ({post, postsDir}) => {
    const preview = post.locator('.preview');
    await expect.poll(() => visibleLines(preview.locator('> p'))).toEqual(['一', '二']);
    expect(await visibleLines(preview.locator('li').first())).toEqual(['三', '四']);
    expect(await visibleLines(preview.locator('blockquote'))).toEqual(['六', '七']);
    expect(fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe(content);
  });

  test('行末の空白 2 つや \\ による改行を、二重にしないこと', async ({post, postsDir}) => {
    const paragraph = post.locator('.preview p');
    fs.writeFileSync(path.join(postsDir, 'memo.md'), '甲\n乙\n丙');
    await expect.poll(() => visibleLines(paragraph)).toEqual(['甲', '乙', '丙']);
    const height = (await paragraph.boundingBox())?.height;

    fs.writeFileSync(path.join(postsDir, 'memo.md'), '子  \n丑\\\n寅');
    await expect.poll(() => visibleLines(paragraph)).toEqual(['子', '丑', '寅']);
    expect((await paragraph.boundingBox())?.height).toBe(height);
  });

  test.describe('改行コードが CRLF のとき', () => {
    test.use({initialPosts: {'memo.md': crlf}});

    test('同じように行を分け、チェックを切り替えた項目だけを書き換えること', async ({post, postsDir}) => {
      const file = path.join(postsDir, 'memo.md');
      const preview = post.locator('.preview');
      await expect.poll(() => visibleLines(preview)).toEqual(['一', '二', '三', '四', '五', '六']);
      expect(fs.readFileSync(file, 'utf8')).toBe(crlf);

      await preview.locator('input').nth(1).click();
      await expect(preview.locator('input').nth(1)).toBeChecked();
      await expect(preview.locator('input').nth(0)).not.toBeChecked();
      await expect.poll(() => fs.readFileSync(file, 'utf8')).toBe(crlf.replace('[ ] 五', '[x] 五'));
    });
  });
});

test.describe('Markdown のプレビューのチェックリスト', () => {
  test.use({initialPosts: {'todo.md': '- [ ] やること\n- [x] 済んだこと\n  1. [ ] 入れ子\n\n> * [X] 引用の中'}});

  test('チェックボックスを押すと、編集に戻らずファイルの [ ] / [x] を書き換えること', async ({post, postsDir}) => {
    const file = path.join(postsDir, 'todo.md');
    const checkboxes = post.locator('.preview input[type="checkbox"]');
    await expect(checkboxes).toHaveCount(4);

    await checkboxes.nth(0).click();
    await expect(checkboxes.nth(0)).toBeChecked();
    await expect.poll(() => fs.readFileSync(file, 'utf8'))
      .toBe('- [x] やること\n- [x] 済んだこと\n  1. [ ] 入れ子\n\n> * [X] 引用の中');

    await checkboxes.nth(1).click();
    await checkboxes.nth(2).click();
    await checkboxes.nth(3).click();
    await expect.poll(() => fs.readFileSync(file, 'utf8'))
      .toBe('- [x] やること\n- [ ] 済んだこと\n  1. [x] 入れ子\n\n> * [ ] 引用の中');

    await expect(post.locator('.preview')).toBeVisible();
    await expect(post.locator('#editor')).toBeHidden();
  });
});

// プレビューから編集に戻り、内容を content にしてカーソルを末尾に置く
async function editList(post: Page, content: string) {
  await post.locator('.preview li').first().click();
  const editor = post.locator('#editor');
  await editor.fill(content);
  await editor.press(TEXT_END);
  return editor;
}

test.describe('Markdown の入力欄のリスト', () => {
  test.use({initialPosts: {'list.md': '- a'}});

  test('箇条書きで Enter を押すと次の行も同じ記号で始まり、空の項目で押すとリストを終えること', async ({post}) => {
    const editor = await editList(post, '- a');
    await editor.press('Enter');
    await editor.pressSequentially('b');
    await expect(editor).toHaveValue('- a\n- b');

    await editor.press('Enter');
    await editor.press('Enter');
    await editor.pressSequentially('c');
    await expect(editor).toHaveValue('- a\n- b\nc');
  });

  test('番号付きリストは番号を増やし、チェックリストはチェックなしで続けること', async ({post}) => {
    const editor = await editList(post, '  1. [x] a');
    await editor.press('Enter');
    await editor.pressSequentially('b');
    await expect(editor).toHaveValue('  1. [x] a\n  2. [ ] b');
  });

  test('項目の途中で押すと、後ろの文字を次の項目に移すこと', async ({post}) => {
    const editor = await editList(post, '* ab');
    await editor.press('ArrowLeft');
    await editor.press('Enter');
    await expect(editor).toHaveValue('* a\n* b');
  });

  test('入力欄の一番下のリストで Enter を押すと、次の行が見える位置までスクロールすること', async ({post}) => {
    const editor = await editList(post, '- a');
    const lines = Array.from({length: 40}, (_, i) => `- 項目 ${i}`).join('\n');
    await editor.fill(lines);
    await editor.press(TEXT_END);
    await editor.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });

    const bottomGap = () => editor.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    await editor.press('Enter');
    await expect(editor).toHaveValue(`${lines}\n- `);
    // 最後の行が見える位置（一番下）までスクロールしている
    expect(await bottomGap()).toBeLessThanOrEqual(1);

    // 見えている行で押しても、余計にスクロールしない
    await editor.press(TEXT_START);
    await editor.press(LINE_END);
    const scrollTop = () => editor.evaluate((el) => el.scrollTop);
    // 先頭の行を見せるスクロールは、入力欄の上の余白の分（数 px）を残して止まるので、0 とは限らない
    await expect.poll(scrollTop).toBeLessThanOrEqual(20);
    const before = await scrollTop();
    await editor.press('Enter');
    await expect(editor).toHaveValue(`- 項目 0\n- \n${lines.slice('- 項目 0\n'.length)}\n- `);
    await expect.poll(scrollTop).toBe(before);
  });

  test('Shift+Enter では普通の改行になり、続けた記号は取り消せること', async ({post}) => {
    const editor = await editList(post, '- a');
    await editor.press('Shift+Enter');
    await expect(editor).toHaveValue('- a\n');

    await editor.press('Backspace');
    await editor.press('Enter');
    await expect(editor).toHaveValue('- a\n- ');
    await editor.press('ControlOrMeta+z');
    await expect(editor).toHaveValue('- a');
  });
});

test.describe('Markdown の入力欄のコードブロック', () => {
  test.use({initialPosts: {'code.md': '- a'}});

  test('閉じていないコードブロックの開きで Enter を押すと、閉じを足して中の行にカーソルを置くこと', async ({post}) => {
    const editor = await editList(post, '- a\n\n```js');
    await editor.press('Enter');
    await editor.pressSequentially('x');
    await expect(editor).toHaveValue('- a\n\n```js\nx\n```');

    await editor.fill('  ~~~~');
    await editor.press(TEXT_END);
    await editor.press('Enter');
    await expect(editor).toHaveValue('  ~~~~\n\n  ~~~~');
  });

  test('閉じの行や、閉じのあるコードブロックの開きで押しても、閉じを足さないこと', async ({post}) => {
    const editor = await editList(post, '```\ncode\n```');
    await editor.press('Enter');
    await expect(editor).toHaveValue('```\ncode\n```\n');

    await editor.fill('```\n```');
    await editor.press(TEXT_START);
    await editor.press(LINE_END);
    await editor.press('Enter');
    await expect(editor).toHaveValue('```\n\n```');
  });

  test('コードブロックの中では、リストを続けないこと', async ({post}) => {
    const editor = await editList(post, '```\n- a');
    await editor.press('Enter');
    await expect(editor).toHaveValue('```\n- a\n');
  });
});

test.describe('フォーカスのない Markdown の付箋', () => {
  test.use({initialPosts: {'todo.md': '- [ ] やること'}});

  test('チェックボックスのクリックでは何も変えず、文字のクリックでは 1 回で編集に戻ること', async ({post, postsDir}) => {
    const checkbox = post.locator('.preview input[type="checkbox"]');
    await expect(checkbox).toBeVisible();
    // 付箋のウィンドウからフォーカスを外した状態にする
    await post.locator('body').evaluate((el) => {
      Object.defineProperty(el.ownerDocument, 'hasFocus', {value: () => false, configurable: true});
    });

    await checkbox.click();
    await new Promise((resolve) => setTimeout(resolve, 300));

    await expect(post.locator('.preview')).toBeVisible();
    await expect(checkbox).not.toBeChecked();
    expect(fs.readFileSync(path.join(postsDir, 'todo.md'), 'utf8')).toBe('- [ ] やること');

    // マウスで切り替えなかったチェックボックスも、スペースなら切り替えられる
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();

    // チェックボックスの横の文字を押す
    await post.locator('.preview li').click({position: {x: 60, y: 5}});
    await expect(post.locator('#editor')).toBeFocused();
    await expect(post.locator('.preview')).toHaveCount(0);
  });
});

test.describe('Markdown のプレビューのコードブロック', () => {
  test.use({initialPosts: {'code.md': '```js\nconst a = 1;\n```\n\n```\nconst b = 2;\n```\n\n```nosuchlang\nconst c = 3;\n```'}});

  test('言語名を書いたコードブロックだけ色を付け、背景は付箋の色のままにすること', async ({post}) => {
    const blocks = post.locator('.preview pre');
    await expect(blocks).toHaveCount(3);
    await expect(blocks.nth(0).locator('.hljs-keyword')).toHaveText('const');
    await expect(blocks.nth(1).locator('[class^="hljs-"]')).toHaveCount(0);
    await expect(blocks.nth(2).locator('[class^="hljs-"]')).toHaveCount(0);

    const background = (selector: string) => post.locator(selector).first().evaluate((el) =>
      el.ownerDocument.defaultView?.getComputedStyle(el).backgroundColor);
    expect(await background('.preview pre code.hljs')).toBe('rgba(0, 0, 0, 0)');
  });
});

test.describe('重い Markdown のプレビュー', () => {
  test.describe('描画で例外が起きるとき', () => {
    const content = '>'.repeat(5000);
    test.use({initialPosts: {'deep.md': content}});

    test('プレーンテキストで表示し、直すとプレビューに戻ること', async ({post, postsDir}) => {
      await expect(post.locator('.preview .plain-text')).toHaveText(content);
      await expect(post.locator('.header-button')).toHaveCount(2);

      fs.writeFileSync(path.join(postsDir, 'deep.md'), '# 直した');
      await expect(post.locator('.preview h1')).toHaveText('直した');
    });
  });

  test.describe('変換が終わらないとき', () => {
    test.use({initialPosts: {'slow.md': '*a_ '.repeat(50_000)}});

    test('固まらずにプレーンテキストで表示し、編集もできること', async ({post}) => {
      const preview = post.locator('.preview');
      await expect(preview.locator('.plain-text')).toBeVisible();
      await expect(preview).toHaveAttribute('aria-busy', 'false', {timeout: 15_000});
      await expect(preview.locator('.plain-text')).toBeVisible();

      await preview.click();
      await expect(post.locator('#editor')).toBeFocused();
    });
  });

  test.describe('長いだけで重くないとき', () => {
    const lines = '- [ ] **やること**\n'.repeat(2000);
    test.use({initialPosts: {'long.md': lines}});

    test('プレビューし、チェックボックスも切り替えられること', async ({post, postsDir}) => {
      const preview = post.locator('.preview');
      await expect(preview.locator('li')).toHaveCount(2000, {timeout: 15_000});

      await preview.locator('input').first().click();
      await expect(preview.locator('input').first()).toBeChecked({timeout: 15_000});
      await expect.poll(() => fs.readFileSync(path.join(postsDir, 'long.md'), 'utf8')).toBe(lines.replace('[ ]', '[x]'));
    });
  });
});

test('カメラや通知などの権限を、画面に許可しないこと', async ({app, post}) => {
  // カメラなどは OS の確認が出ないよう、要求せずに状態だけを調べる
  const states = (page: Page) => page.evaluate(`Promise.all(
    ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'midi'].map(async (name) =>
      [name, (await navigator.permissions.query({name})).state]))`);
  const denied = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'midi'].map((name) => [name, 'denied']);
  expect(await states(post)).toEqual(denied);
  // 要求しても許可されないこと
  expect(await post.evaluate('Notification.requestPermission()')).toBe('denied');
  expect(await post.evaluate(`navigator.requestMIDIAccess().then(() => 'granted', (error) => error.name)`)).not.toBe('granted');

  // 設定の画面でも同じ
  const opened = app.waitForEvent('window');
  await app.evaluate(({Menu}) => {
    Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label === '設定...')?.click();
  });
  const settings = await opened;
  await settings.waitForLoadState();
  expect(await states(settings)).toEqual(denied);

  // フォントの一覧は、フォントを選べる画面だけに許可する
  const fontState = (page: Page) => page.evaluate(`navigator.permissions.query({name: 'local-fonts'}).then(({state}) => state)`);
  expect(await fontState(post)).toBe('denied');
  expect(await fontState(settings)).toBe('granted');
  const fontPage = await openFont(app, post);
  expect(await fontState(fontPage)).toBe('granted');
  expect(await states(fontPage)).toEqual(denied);
});

test('CSP で、画面からファイルの読み込み・フォームの送信・基準の URL の変更をさせないこと', async ({app, post}) => {
  // それぞれを試し、CSP のどの指定で止まったかを返す。止まらなければ、時間切れで null になる
  const blocked = (page: Page) => page.evaluate(`(async () => {
    const attempt = (action) => new Promise((resolve) => {
      document.addEventListener('securitypolicyviolation', (event) => resolve(event.effectiveDirective), {once: true});
      setTimeout(() => resolve(null), 2000);
      action();
    });
    const add = (tag, props) => document.body.appendChild(Object.assign(document.createElement(tag), props));
    return [
      await attempt(() => fetch('file:///etc/hosts').catch(() => {})),
      await attempt(() => add('iframe', {src: 'file:///etc/hosts'})),
      await attempt(() => add('style', {textContent: 'body {}'})),
      await attempt(() => add('form', {action: 'https://example.invalid/'}).submit()),
      await attempt(() => add('base', {href: 'https://example.invalid/'}))
    ];
  })()`);
  const directives = ['connect-src', 'frame-src', 'style-src-elem', 'form-action', 'base-uri'];

  // アイコンのフォントは読み込めること
  expect(await post.evaluate(`document.fonts.load('12px FontAwesome', '\\uf067').then((fonts) => fonts.length)`)).toBe(1);
  expect(await blocked(post)).toEqual(directives);
  expect(await blocked(await openSettings(app))).toEqual(directives);
});

test.describe('配布版', () => {
  // Electron の app.isPackaged を true にして起動し、付箋と設定の画面が開くのを待って、出力を返す。
  // Playwright はデバッグ用のポートでアプリを操作するので使えない。代わりに packaged-probe.cjs が様子を書き出す
  const runPackaged = async (appDir: string, testInfo: TestInfo, args: string[], env: Record<string, string> = {}) => {
    // 配布版の既定の付箋フォルダは本物の書類フォルダの下なので、必ずテスト用のフォルダを指定しておく
    const userData = testInfo.outputPath('user-data');
    fs.mkdirSync(userData, {recursive: true});
    fs.writeFileSync(path.join(userData, 'status.json'), JSON.stringify({folder: path.join(appDir, 'posts')}));

    const child = spawn(electronPath as unknown as string, [
      '-r', path.join(__dirname, 'no-focus.cjs'), '-r', path.join(__dirname, 'packaged-probe.cjs'),
      appDir, `--user-data-dir=${userData}`, ...args
    ], {
      env: {...process.env, ELECTRON_FORCE_IS_PACKAGED: 'true', ...env},
      // 3 と 4 は --remote-debugging-pipe が要求の受け取りと応答に使う
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe']
    });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const output = {log: '', pipe: ''};
    child.stdout?.on('data', (data) => { output.log += data; });
    child.stderr?.on('data', (data) => { output.log += data; });
    const [requests, responses] = [child.stdio[3] as Writable, child.stdio[4] as Readable];
    responses.on('data', (data) => { output.pipe += data; });
    // アプリが読まずに終了すると書き込みが失敗するが、応答がないことだけを見るので構わない
    requests.on('error', () => {});
    requests.write('{"id":1,"method":"Browser.getVersion"}\0');
    try {
      await expect.poll(() => output.log, {timeout: 15_000}).toMatch(/loaded=.*\/settings\.html/);
    } finally {
      child.kill();
      await exited;
    }
    return output;
  };

  test('環境変数 ELECTRON_RENDERER_URL を無視し、指定された URL を画面として開かないこと', async ({appDir}, testInfo) => {
    const {log} = await runPackaged(appDir, testInfo, [], {ELECTRON_RENDERER_URL: 'data:text/html,evil'});
    expect(log).toMatch(/packaged=true loaded=file:.*\/index\.html/);
    expect(log).toMatch(/packaged=true loaded=file:.*\/settings\.html/);
    expect(log).not.toContain('loaded=data:');
  });

  // 両方を付けるとパイプだけが使われるので、1 つずつ確かめる
  for (const option of ['--remote-debugging-port=0', '--remote-debugging-pipe']) {
    test(`${option} を付けても、外から画面を操作できないこと`, async ({appDir}, testInfo) => {
      const {log, pipe} = await runPackaged(appDir, testInfo, [option]);
      expect(log).toContain('packaged=true');
      expect(log).not.toContain('DevTools listening');
      expect(pipe).toBe('');
    });
  }
});

test.describe('Markdown のプレビューの HTML', () => {
  test.use({initialPosts: {'html.md': '<b>太字</b><img src="x" onerror="document.title=\'xss\'">'}});

  test('HTML をタグとして解釈せず、そのままの文字として表示すること', async ({post}) => {
    const preview = post.locator('.preview');
    await expect(preview).toContainText('<b>太字</b>');
    await expect(preview.locator('b, img')).toHaveCount(0);
    expect(await post.title()).not.toBe('xss');
  });
});

test.describe('Markdown のプレビューの画像', () => {
  test('付箋フォルダの中の画像だけを表示すること', async ({launch, postsDir}, testInfo) => {
    const png = fs.readFileSync(path.join(__dirname, '../icons/tray.png'));
    const outside = testInfo.outputPath('app', 'outside.png');
    fs.writeFileSync(outside, png);
    fs.mkdirSync(path.join(postsDir, 'images'));
    fs.writeFileSync(path.join(postsDir, 'images', '写 真.png'), png);
    fs.writeFileSync(path.join(postsDir, 'top.png'), png);
    fs.symlinkSync(outside, path.join(postsDir, 'link.png'));
    fs.rmSync(path.join(postsDir, 'post_0.txt'));
    fs.writeFileSync(path.join(postsDir, 'image.md'), [
      '![ok](top.png)',
      '![ok](<./images/写 真.png>)',
      `![ok](<${path.join(postsDir, 'top.png')}>)`,
      '![ng](../outside.png)',
      '![ng](..%2Foutside.png)',
      `![ng](<${outside}>)`,
      `![ng](<file://${outside}>)`,
      `![ng](</${outside}>)`,
      '![ng](link.png)',
      '![ng](image.md)',
      '![ng](missing.png)'
    ].join('\n\n'));

    const app = await launch();
    const post = await app.firstWindow();
    const loaded = (alt: string) => post.locator(`.preview img[alt="${alt}"]`)
      .evaluateAll((images) => images.map((image) => Reflect.get(image, 'naturalWidth') > 0));
    await expect.poll(() => loaded('ok')).toEqual([true, true, true]);
    await expect.poll(() => post.locator('.preview img')
      .evaluateAll((images) => images.every((image) => Reflect.get(image, 'complete') === true))).toBe(true);
    expect(await loaded('ng')).toEqual(Array(8).fill(false));

    // 専用の URL を通さずに file: の画像を直接読み込むこともできないこと
    expect(await post.evaluate(`new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve('load');
      image.onerror = () => resolve('error');
      image.src = ${JSON.stringify(`file://${encodeURI(outside)}`)};
    })`)).toBe('error');
    await app.close();
  });
});

test.describe('付箋に入れる画像', () => {
  test.use({initialPosts: {'memo.md': '# memo'}});

  const png = fs.readFileSync(path.join(__dirname, '../icons/tray.png'));
  const NAME = /^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.png$/;
  const LINK = String.raw`!\[\]\(images/\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?\.png\)`;
  const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
  const images = (dir: string) => fs.existsSync(path.join(dir, 'images')) ? fs.readdirSync(path.join(dir, 'images')).toSorted() : [];

  interface TestFile {
    name: string;
    type?: string;
    size?: number;
  }
  // 本物のクリップボードには触れず、貼り付けやドロップのイベントを送る。イベントが付箋で処理されたかを返す
  const send = (page: Page, event: 'paste' | 'drop', target: string, files: TestFile[], text = '') => page.evaluate(`(() => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(png.toString('base64'))}), (c) => c.charCodeAt(0));
    for (const {name, type, size} of ${JSON.stringify(files)}) {
      data.items.add(new File([size ? new Uint8Array(size) : bytes], name, {type: type ?? 'image/png'}));
    }
    if (${JSON.stringify(text)}) {
      data.setData('text/plain', ${JSON.stringify(text)});
    }
    const init = {bubbles: true, cancelable: true};
    const event = ${JSON.stringify(event)} === 'paste'
      ? new ClipboardEvent('paste', {...init, clipboardData: data})
      : new DragEvent('drop', {...init, dataTransfer: data});
    return !document.querySelector(${JSON.stringify(target)}).dispatchEvent(event);
  })()`);
  const edit = async (page: Page) => {
    await page.locator('.preview').click({position: {x: 100, y: 140}});
    await expect(page.locator('#editor')).toBeFocused();
  };

  // ダイアログを出さずに詳細を記録し、最初のボタンを選んだことにする
  const stubDetail = (app: ElectronApplication) => app.evaluate(({dialog}) => {
    const details: string[] = [];
    Reflect.set(globalThis, 'details', details);
    Object.assign(dialog, {showMessageBox: (...args: unknown[]) => {
      details.push(String(Reflect.get(Object(args.at(-1)), 'detail')));
      return Promise.resolve({response: 0, checkboxChecked: false});
    }});
  });
  const details = (app: ElectronApplication): Promise<string[]> => app.evaluate(() => Reflect.get(globalThis, 'details'));

  test('編集中に貼り付けると、保存してカーソルの位置に入れ、取り消せて、プレビューに表示すること', async ({post, postsDir}) => {
    const editor = post.locator('#editor');
    await edit(post);
    await editor.fill('ab');
    await editor.press('ArrowLeft');
    expect(await send(post, 'paste', '#editor', [{name: 'image.png'}])).toBe(true);
    await expect(editor).toHaveValue(new RegExp(`^a${LINK}b$`));
    expect(images(postsDir)).toEqual([expect.stringMatching(NAME)]);
    expect(fs.readFileSync(path.join(postsDir, 'images', images(postsDir)[0])).equals(png)).toBe(true);

    await editor.press('ControlOrMeta+z');
    await expect(editor).toHaveValue('ab');
    await editor.press('ControlOrMeta+Shift+z');
    await editor.blur();
    await expect.poll(() => post.locator('.preview img').evaluate((image) => Reflect.get(image, 'naturalWidth') > 0)).toBe(true);
    expect(read(postsDir, 'memo.md')).toMatch(new RegExp(`^a${LINK}b$`));
  });

  test('画像データと文字の両方があるときは文字を、コピーした画像ファイルなら画像を入れること', async ({post, postsDir}) => {
    await edit(post);
    expect(await send(post, 'paste', '#editor', [{name: 'image.png'}], 'cell')).toBe(false);
    expect(images(postsDir)).toEqual([]);

    // ディスクにあるファイルは、ファイル選択の欄を通して用意する
    await post.evaluate(`document.body.append(Object.assign(document.createElement('input'), {type: 'file', id: 'file'}))`);
    await post.locator('#file').setInputFiles(path.join(__dirname, '../icons/tray.png'));
    await post.locator('#editor').focus();
    expect(await post.evaluate(`(() => {
      const data = new DataTransfer();
      data.items.add(document.getElementById('file').files[0]);
      data.setData('text/plain', 'tray.png');
      return !document.getElementById('editor').dispatchEvent(
        new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: data}));
    })()`)).toBe(true);
    await expect.poll(() => images(postsDir)).toEqual([expect.stringMatching(NAME)]);
  });

  test('プレビューに落とすと、画像だけを内容の最後に入れて保存し、プレビューのままにすること', async ({post, postsDir}) => {
    await expect(post.locator('.preview')).toBeVisible();
    // 画像がないときは何も入れないが、ファイルを開く動作もさせない
    expect(await send(post, 'drop', '.preview', [{name: 'a.txt', type: 'text/plain'}])).toBe(true);
    expect(await send(post, 'drop', '.preview',
      [{name: 'a.png'}, {name: 'a.txt', type: 'text/plain'}, {name: 'b.PNG'}])).toBe(true);
    await expect.poll(() => read(postsDir, 'memo.md')).toMatch(new RegExp(`^# memo\n\n${LINK}\n\n${LINK}$`));
    expect(images(postsDir)).toHaveLength(2);
    await expect(post.locator('.preview img')).toHaveCount(2);
  });

  test('編集中に落とすと、カーソルの位置に入れること', async ({post}) => {
    await edit(post);
    await post.locator('#editor').fill('ab');
    await post.locator('#editor').press('ArrowLeft');
    await send(post, 'drop', '#editor', [{name: 'a.png'}]);
    await expect(post.locator('#editor')).toHaveValue(new RegExp(`^a${LINK}b$`));
  });

  test('対応していない形式や大きすぎる画像は入れずに知らせ、入れられる画像は入れること', async ({app, post, postsDir}) => {
    await expect(post.locator('.preview')).toBeVisible();
    await stubDetail(app);
    await send(post, 'drop', '.preview',
      [{name: 'a.heic', type: ''}, {name: 'big.png', size: 20 * 1024 * 1024 + 1}, {name: 'ok.png'}]);
    await expect.poll(() => read(postsDir, 'memo.md')).toMatch(new RegExp(`^# memo\n\n${LINK}$`));
    expect(images(postsDir)).toHaveLength(1);
    expect(await details(app)).toEqual([
      expect.stringMatching(/^a\.heic: 対応していない形式です。.*\nbig\.png: 20MB を超えています。$/)
    ]);
  });

  test('images が付箋フォルダの外へのリンクのときは、保存しないこと', async ({app, post, postsDir}, testInfo) => {
    const outside = testInfo.outputPath('outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(postsDir, 'images'));
    await expect(post.locator('.preview')).toBeVisible();
    await stubDetail(app);
    await send(post, 'drop', '.preview', [{name: 'a.png'}]);
    await expect.poll(() => details(app)).toEqual([expect.stringContaining('付箋フォルダの外へのリンク')]);
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(read(postsDir, 'memo.md')).toBe('# memo');
  });

  test.describe('使っていない画像を片付けるとき', () => {
    const image = (n: number) => `2026-12-29_10300${n}.png`;
    const link = (n: number) => `![](images/${image(n)})`;
    test.use({initialPosts: {'memo.md': `memo ${link(1)}`, 'draft.md': 'draft'}});

    const putImages = (dir: string) => {
      fs.mkdirSync(path.join(dir, 'images'));
      for (const file of [...[0, 1, 2, 3, 4, 5].map(image), 'own.png']) {
        fs.writeFileSync(path.join(dir, 'images', file), png);
      }
      fs.mkdirSync(path.join(dir, 'archive'));
      fs.writeFileSync(path.join(dir, 'archive', '2026-12-28_103000_old.md'), link(2));
      fs.mkdirSync(path.join(dir, 'vault', 'notes'), {recursive: true});
      fs.writeFileSync(path.join(dir, 'vault', 'notes', 'note.md'), link(3));
    };
    // 確認ダイアログで button を押したことにして、出たダイアログの内容を記録する
    const stubDialog = (app: ElectronApplication, button: string) => app.evaluate(({dialog}, name) => {
      const shown: {message: string; detail?: string; buttons?: string[]}[] = [];
      Reflect.set(globalThis, 'cleanDialogs', shown);
      Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
        shown.push({message: options.message, detail: options.detail, buttons: options.buttons});
        return Promise.resolve({response: Math.max(0, options.buttons?.indexOf(name) ?? 0), checkboxChecked: false});
      }});
    }, button);
    const shownDialogs = (app: ElectronApplication) => app.evaluate(() => Reflect.get(globalThis, 'cleanDialogs'));

    test('どこからも使われていない取り込み画像だけを消し、使っている画像と自分で置いた画像は残すこと', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      // 保存していない編集で使っている画像も残すこと
      const draft = await findPost(app, 'draft');
      await edit(draft);
      await draft.locator('#editor').fill(link(4));
      await stubDialog(app, '削除');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(2);

      const [confirm] = await shownDialogs(app);
      expect(confirm.message).toContain('2 枚');
      expect(confirm.buttons).toEqual(['削除', 'キャンセル', 'images フォルダを開く']);
      expect(images(postsDir)).toEqual([image(1), image(2), image(3), image(4), 'own.png']);
    });

    test('「キャンセル」を選ぶと何も消さないこと', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      await stubDialog(app, 'キャンセル');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(1);
      expect(images(postsDir)).toHaveLength(7);
    });

    test('使っていない画像がないときは知らせること', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      fs.mkdirSync(path.join(postsDir, 'images'));
      fs.writeFileSync(path.join(postsDir, 'images', 'own.png'), png);
      await stubDialog(app, 'OK');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => await shownDialogs(app)).toEqual([expect.objectContaining({message: '使っていない画像はありません。'})]);
      expect(images(postsDir)).toEqual(['own.png']);
    });

    test('読めないファイルがあるときは、何も消さずにそのファイル名を知らせること', async ({app, post: _post, postsDir}) => {
      test.skip(process.platform === 'win32', 'chmod でファイルを読めなくできないため');
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      fs.chmodSync(path.join(postsDir, 'vault', 'notes', 'note.md'), 0);
      await stubDialog(app, 'OK');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(1);
      expect((await shownDialogs(app))[0].detail).toContain('note.md');
      expect(images(postsDir)).toHaveLength(7);
    });

    // archive/ をフォルダへのリンクにして、アーカイブした付箋を別の場所に置く
    const linkArchive = (dir: string) => {
      // 別のドライブへは rename で移せないので、一時フォルダではなくテストの出力先（アプリの隣）に置く
      const real = path.resolve(dir, '../../archive-real');
      fs.renameSync(path.join(dir, 'archive'), real);
      fs.symlinkSync(real, path.join(dir, 'archive'));
      return real;
    };

    test('archive/ がフォルダへのリンクでも、リンク先の付箋で使っている画像は残すこと', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      linkArchive(postsDir);
      await stubDialog(app, '削除');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(2);
      expect((await shownDialogs(app))[0].message).toContain('3 枚');
      expect(images(postsDir)).toEqual([image(1), image(2), image(3), 'own.png']);
    });

    test('archive/ がリンクで、リンク先に読めないファイルがあるときは、何も消さずにそのファイル名を知らせること', async ({app, post: _post, postsDir}) => {
      test.skip(process.platform === 'win32', 'chmod でファイルを読めなくできないため');
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      const real = linkArchive(postsDir);
      fs.chmodSync(path.join(real, '2026-12-28_103000_old.md'), 0);
      await stubDialog(app, 'OK');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(1);
      expect((await shownDialogs(app))[0].detail).toContain('2026-12-28_103000_old.md');
      expect(images(postsDir)).toHaveLength(7);
    });

    test('archive/ がリンクで、リンク先が見つからないときは、何も消さずに archive を読めなかったと知らせること', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      const real = linkArchive(postsDir);
      fs.renameSync(real, `${real}-gone`);
      await stubDialog(app, 'OK');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(1);
      expect((await shownDialogs(app))[0].detail).toContain('archive');
      expect(images(postsDir)).toHaveLength(7);
    });

    test('archive/ がないときは、これまでどおり片付けられること', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      fs.rmSync(path.join(postsDir, 'archive'), {recursive: true});
      await stubDialog(app, '削除');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(2);
      expect(images(postsDir)).not.toHaveLength(7);
    });

    test('archive/ が付箋フォルダ自身へのリンクのような循環でも、調べ終わること', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(2);
      putImages(postsDir);
      fs.rmSync(path.join(postsDir, 'archive'), {recursive: true});
      fs.symlinkSync(postsDir, path.join(postsDir, 'archive'));
      await stubDialog(app, '削除');
      const settings = await openSettings(app);
      await settings.locator('#clean-images').click();
      await expect.poll(async () => (await shownDialogs(app)).length).toBe(2);
      expect(images(postsDir)).toEqual([image(1), image(3), 'own.png']);
    });
  });

  test.describe('Markdown ではない付箋', () => {
    test.use({initialPosts: {'post_0.txt': 'hello'}});

    test('画像を貼り付けても落としても、何もしないこと', async ({post, postsDir}) => {
      await post.locator('#editor').focus();
      expect(await send(post, 'paste', '#editor', [{name: 'a.png'}])).toBe(false);
      expect(await send(post, 'drop', '#editor', [{name: 'a.png'}])).toBe(true);
      // 画面を通さずに頼まれても保存しないこと
      expect(await post.evaluate(`markit.saveImages([{name: 'a.png', data: new Uint8Array(1)}])`)).toEqual([]);
      expect(images(postsDir)).toEqual([]);
      await expect(post.locator('#editor')).toHaveValue('hello');
    });
  });

  test.describe('片付けたとき', () => {
    const image = (n: number) => `2026-12-29_10300${n}.png`;
    const link = (n: number) => `![](images/${image(n)})`;
    test.use({initialPosts: {
      'memo.md': `memo ${[0, 1, 2, 3].map(link).join(' ')} ![](images/own.png)`,
      'other.md': `other ${link(1)}`,
      'draft.md': 'draft'
    }});

    const putImages = (dir: string) => {
      fs.mkdirSync(path.join(dir, 'images'));
      for (const file of [...[0, 1, 2, 3, 4].map(image), 'own.png']) {
        fs.writeFileSync(path.join(dir, 'images', file), png);
      }
      fs.mkdirSync(path.join(dir, 'archive'));
      fs.writeFileSync(path.join(dir, 'archive', '2026-12-28_103000_old.md'), link(2));
    };
    const deletePost = async (app: ElectronApplication, start: string) => {
      const contents = await shownContents(app);
      await focusPost(app, await findPost(app, contents.find((content) => content.startsWith(start))!));
      await clickMenu(app, '完全に削除...');
    };

    test('完全に削除すると、その付箋だけの取り込み画像を消し、ほかで使う画像と自分で置いた画像は残すこと', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(3);
      putImages(postsDir);
      // 保存していない編集で使っている画像も残すこと
      const draft = await findPost(app, 'draft');
      await edit(draft);
      await draft.locator('#editor').fill(link(3));
      await stubDetail(app);
      await deletePost(app, 'memo');
      await expect.poll(() => windowCount(app)).toBe(2);

      expect(read(postsDir, 'draft.md')).toBe('draft');
      expect(images(postsDir)).toEqual([image(1), image(2), image(3), image(4), 'own.png']);
      expect(await details(app)).toEqual([expect.stringMatching(
        /\nこの付箋の画像 1 枚も消します。\nほかの付箋でも使っている画像 3 枚は残します。$/)]);
    });

    test('読めないファイルがあるときは、使われているかもしれない画像を残すこと', async ({app, post: _post, postsDir}) => {
      test.skip(process.platform === 'win32', 'chmod でファイルを読めなくできないため');
      await expect.poll(async () => (await shownContents(app)).length).toBe(3);
      putImages(postsDir);
      fs.chmodSync(path.join(postsDir, 'archive', '2026-12-28_103000_old.md'), 0);
      await stubDetail(app);
      await deletePost(app, 'memo');
      await expect.poll(() => windowCount(app)).toBe(2);
      expect(images(postsDir)).toHaveLength(6);
      expect(await details(app)).toEqual([expect.stringContaining('確かめられない画像 3 枚は残します。')]);
    });

    test('アーカイブでは画像を残し、付箋に戻すとまた表示すること', async ({app, post: _post, postsDir}) => {
      await expect.poll(async () => (await shownContents(app)).length).toBe(3);
      putImages(postsDir);
      await (await findPost(app, `other ${link(1)}`)).locator('.fa-archive').click();
      await expect.poll(() => windowCount(app)).toBe(2);
      expect(images(postsDir)).toHaveLength(6);

      await expect.poll(() => restoreLabels(app)).toContainEqual(expect.stringMatching(/^other/));
      await clickRestore(app, 'other');
      await expect.poll(async () => (await shownContents(app)).length).toBe(3);
      const restored = await findPost(app, `other ${link(1)}`);
      await expect.poll(() => restored.locator('.preview img').evaluate((e) => Reflect.get(e, 'naturalWidth') > 0)).toBe(true);
    });
  });
});

test.describe('Markdown のプレビューのリンクの行き先', () => {
  test.use({initialPosts: {'hint.md': [
    '[https://bank.example](https://evil.example/login "https://bank.example")',
    '[user](https://bank.example@evil.example/)',
    `[long](https://evil.example/${'a'.repeat(300)})`,
    '[![pic](x.png "https://bank.example")](https://evil.example/pic)',
    '[file](file:///etc/hosts)'
  ].join('\n\n')}});

  test('マウスを乗せると本当の行き先を出し、外すと消すこと', async ({post}) => {
    const links = post.locator('.preview a');
    const hint = post.locator('.link-hint');
    await expect(links.first()).toBeVisible();
    await expect(hint).toHaveCount(0);

    await links.nth(0).hover();
    await expect(hint).toHaveText('https://evil.example/login');
    await expect(links.nth(0)).not.toHaveAttribute('title');

    await links.nth(1).hover();
    await expect(hint).toHaveText('https://evil.example/');

    await links.nth(2).hover();
    await expect(hint).toHaveText(`https://evil.example/${'a'.repeat(99)}…`);
    // 長くても付箋に収まること
    const box = (await hint.boundingBox())!;
    const body = (await post.locator('.body').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(body.y);
    expect(box.y + box.height).toBeLessThanOrEqual(body.y + body.height);
    expect(box.width).toBeLessThanOrEqual(body.width);

    // 画像のタイトルではなくリンクが、マウスを受けること
    await links.nth(3).hover();
    await expect(hint).toHaveText('https://evil.example/pic');
    await expect(links.nth(3).locator('img')).toHaveCSS('pointer-events', 'none');

    // ブラウザで開かないリンクでは出さない
    await links.nth(4).hover();
    await expect(hint).toHaveCount(0);

    await links.nth(0).hover();
    await expect(hint).toHaveCount(1);
    await post.locator('.header').hover({position: {x: 100, y: 5}});
    await expect(hint).toHaveCount(0);
  });
});

test.describe('Markdown のプレビューのリンク', () => {
  test.use({initialPosts: {'link.md': '[web](https://example.com/) [file](file:///etc/hosts)'}});

  test('http / https のリンクだけブラウザで開き、付箋のウィンドウは移らないこと', async ({app, post}) => {
    await recordOpenExternal(app);
    const url = post.url();

    await post.locator('.preview a', {hasText: 'web'}).click();
    await expect.poll(() => openedUrls(app)).toEqual(['https://example.com/']);

    await post.locator('.preview a', {hasText: 'file'}).click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await openedUrls(app)).toEqual(['https://example.com/']);

    expect(post.url()).toBe(url);
    // リンクを押しても編集には戻らない
    await expect(post.locator('.preview')).toBeVisible();
  });

  test('ページから別の URL へ移ろうとしても、付箋のウィンドウは移らずブラウザで開くこと', async ({app, post}) => {
    await recordOpenExternal(app);
    const url = post.url();

    // Playwright の操作は取り消された移動を待ち続けるので、確かめるのもメインプロセスから行う
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]?.webContents
      .executeJavaScript('location.href = "https://example.com/moved"'));
    await expect.poll(() => openedUrls(app)).toEqual(['https://example.com/moved']);
    expect(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]?.webContents.getURL()))
      .toBe(url);
  });
});

test.describe('Markdown ではないファイルの付箋', () => {
  test.use({initialPosts: {'memo.txt': 'memo'}});

  test('Markdown マークを表示しないこと', async ({post}) => {
    await expect(post.locator('.file-name')).toHaveText('memo.txt');
    await expect(post.locator('.markdown-icon')).toHaveCount(0);
  });

  test('テキストファイルならファイル名の前にテキストのマークを表示すること', async ({post}) => {
    await expect(post.locator('.text-icon')).toBeVisible();
  });

  test('# で始まる内容でもプレビューせず、テキストのまま表示すること', async ({post, postsDir}) => {
    fs.writeFileSync(path.join(postsDir, 'memo.txt'), '# not heading');
    await expect(post.locator('#editor')).toHaveValue('# not heading');
    await expect(post.locator('#editor')).toBeVisible();
    await expect(post.locator('.preview')).toHaveCount(0);
  });

  test('リストの項目で Enter を押しても、記号を続けないこと', async ({post}) => {
    const editor = post.locator('#editor');
    await editor.fill('- a');
    await editor.press('Enter');
    await expect(editor).toHaveValue('- a\n');
  });

  test('Esc を押しても入力欄のままで、Enter とスペースは普通に入力できること', async ({post}) => {
    const editor = post.locator('#editor');
    await editor.fill('a');
    await editor.press('Escape');
    await expect(editor).toBeFocused();
    await post.keyboard.press('Enter');
    await post.keyboard.press('Space');
    await expect(editor).toHaveValue('a\n ');
  });
});

test.describe('ファイル名が長いとき', () => {
  test.use({initialPosts: {[`${'long-file-name-'.repeat(5)}.txt`]: 'long'}});

  test('ヘッダーに収まらない分を ... で省略すること', async ({post}) => {
    const fileName = post.locator('.file-name');
    await expect(fileName).toHaveCSS('text-overflow', 'ellipsis');
    const {scrollWidth, clientWidth} = await fileName.evaluate((el) =>
      ({scrollWidth: el.scrollWidth, clientWidth: el.clientWidth}));
    expect(scrollWidth).toBeGreaterThan(clientWidth);
    // ボタンを押し出さずにヘッダーの中に収まっていること
    await expect(post.locator('.fa-archive')).toBeInViewport({ratio: 1});
  });
});

test('編集してフォーカスを外すとファイルに保存されること', async ({post, postsDir}) => {
  const editor = post.locator('#editor');
  await editor.fill('edited text');
  await editor.blur();

  await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_0.txt'), 'utf8'))
    .toBe('edited text');
});

test('ファイルを外から書き換えると画面に反映されること', async ({post, postsDir}) => {
  fs.writeFileSync(path.join(postsDir, 'post_0.txt'), 'external change');

  await expect(post.locator('#editor')).toHaveValue('external change');
});

test('ファイルを外から空にすると画面も空になり、フォーカスを外しても元に戻らないこと', async ({post, postsDir}) => {
  const fullPath = path.join(postsDir, 'post_0.txt');
  const editor = post.locator('#editor');
  await expect(editor).toHaveValue('hello');

  fs.writeFileSync(fullPath, '');
  await expect(editor).toHaveValue('');

  await editor.focus();
  await editor.blur();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(fs.readFileSync(fullPath, 'utf8')).toBe('');
});

test('ヘッダーのボタンにマウスを乗せると、名前とショートカットの案内が付箋に収まって出ること', async ({post}) => {
  for (const [icon, label, shortcut] of [
    ['.fa-plus', '新しい付箋', isMac ? '⌘N' : 'Ctrl+N'], ['.fa-archive', 'アーカイブ', isMac ? '⌘W' : 'Ctrl+W']
  ]) {
    const hint = post.locator(`${icon} .button-hint`);
    await expect(hint).toBeHidden();
    await post.locator(icon).hover();
    await expect(hint).toBeVisible();
    // toBeVisible は透明でも通るので、不透明なことも確かめる
    await expect(hint).toHaveCSS('opacity', '1');
    await expect(hint).toHaveText(`${label}${shortcut}`);
    await expect(hint).toBeInViewport({ratio: 1});
  }
});

test.describe('ヘッダーの上のマウス', () => {
  test.use({initialPosts: {'post_0.txt': 'a', 'post_1.txt': 'b'}});

  // E2E のマウス操作はドラッグ領域でもページに届き、本物の動きと違うので、OS のカーソルの位置を差し替えて確かめる
  test('ヘッダーに乗せるとボタンが見え、外すと消え、重なった下の付箋では見えないこと', async ({app, post: _post}) => {
    await expect.poll(async () => (await shownContents(app)).length).toBe(2);
    const moveCursor = (x: number, y: number) => app.evaluate(({screen}, point) => {
      Object.assign(screen, {getCursorScreenPoint: () => point});
    }, {x, y});
    await moveCursor(0, 0);

    // 2 枚を重ねる。上の付箋の本文が、下の付箋のヘッダーの右側に重なる
    const place = (page: Page, x: number, y: number, front: boolean) =>
      app.browserWindow(page).then((window) => window.evaluate((w, to) => {
        w.setBounds({x: to.x, y: to.y, width: 200, height: 200});
        if (to.front) {
          w.emit('focus');
        }
        return w.getBounds();
      }, {x, y, front}));
    const [lower, upper] = app.windows();
    const low = await place(lower, 300, 400, false);
    const up = await place(upper, 400, 300, true);

    // 本物のカーソルが付箋の本文に重なっていると、:hover でボタンが見えてしまう。
    // それに左右されないよう、消えたことは色ではなく、ヘッダーに乗った印のクラスで確かめる
    const expectHovered = async (lowerHovered: boolean, upperHovered: boolean) => {
      for (const [page, hovered] of [[lower, lowerHovered], [upper, upperHovered]] as const) {
        await expect(page.locator('.post.header-hovered')).toHaveCount(hovered ? 1 : 0);
        if (hovered) {
          await expect(page.locator('.fa-plus')).toHaveCSS('color', 'rgb(165, 165, 165)');
          await expect(page.locator('.fa-archive')).toHaveCSS('color', 'rgb(165, 165, 165)');
        }
      }
    };
    await expectHovered(false, false);

    // 上の付箋のヘッダーの中央
    await moveCursor(up.x + 100, up.y + 15);
    await expectHovered(false, true);
    // 上へ出る
    await moveCursor(up.x + 100, up.y - 1);
    await expectHovered(false, false);
    // 下の付箋のヘッダーの、重なっていないところ
    await moveCursor(low.x + 50, low.y + 15);
    await expectHovered(true, false);
    // 下の付箋のヘッダーの、上の付箋に隠れたところ。本文の上では :hover に任せるので、どちらにも知らせない
    await moveCursor(low.x + 150, low.y + 15);
    await expectHovered(false, false);

    // 下の付箋を手前に出すと、同じ場所でも下の付箋のヘッダーになる
    await app.browserWindow(lower).then((window) => window.evaluate((w) => w.emit('focus')));
    await expectHovered(true, false);
  });
});

test('+ボタンで新しい付箋が追加されること', async ({app, post, postsDir}) => {
  const newWindow = app.waitForEvent('window');
  await post.locator('.fa-plus').click();
  await newWindow;

  // 新しい付箋は Markdown のファイルで作る。post_0.txt がある番号 0 は使わない
  expect(fs.existsSync(path.join(postsDir, 'post_1.md'))).toBe(true);
  expect(fs.existsSync(path.join(postsDir, 'post_0.md'))).toBe(false);
  await expect.poll(() => windowCount(app)).toBe(2);
  // フォルダ監視の 'add' が遅れて届いても二重に開かないこと
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await windowCount(app)).toBe(2);
});

test.describe('完全に削除', () => {
  for (const [button, response, removed] of [['削除', 0, true], ['キャンセル', 1, false]] as const) {
    test(`メニューの「完全に削除」は Shift+Cmd+D で、確認で「${button}」を選ぶと${removed ? 'アーカイブに残さずに消す' : '何もしない'}こと`, async ({app, post: _post, postsDir}) => {
      expect(await menuAccelerator(app, '完全に削除...')).toBe('Shift+CmdOrCtrl+D');
      await app.evaluate(({dialog}, answer) => {
        const messages: string[] = [];
        Reflect.set(globalThis, 'messages', messages);
        Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
          messages.push(options.message);
          return Promise.resolve({response: answer, checkboxChecked: false});
        }});
      }, response);
      await focusFirstWindow(app);
      await clickMenu(app, '完全に削除...');

      await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'messages')))
        .toEqual(['「post_0.txt」を完全に削除しますか？']);
      await expect.poll(() => windowCount(app)).toBe(removed ? 0 : 1);
      expect(fs.readdirSync(postsDir)).toEqual(removed ? [] : ['post_0.txt']);
    });
  }

  test.describe('今後はこのダイアログを表示しない', () => {
    test.use({initialPosts: {'post_0.txt': 'a', 'post_1.txt': 'b', 'post_2.txt': 'c'}});

    // 確認ダイアログを差し替え、出たメッセージを記録して、チェックボックスを付けて answer のボタンを選んだことにする
    const stubDialog = (app: ElectronApplication, answer: number) => app.evaluate(({dialog}, response) => {
      const messages: string[] = [];
      Reflect.set(globalThis, 'messages', messages);
      Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
        messages.push(`${options.message} [${options.checkboxLabel}]`);
        return Promise.resolve({response, checkboxChecked: true});
      }});
    }, answer);
    const messages = (app: ElectronApplication) => app.evaluate(() => Reflect.get(globalThis, 'messages'));
    const message = (file: string) => `「${file}」を完全に削除しますか？ [今後はこのダイアログを表示しない]`;
    const deletePost = async (app: ElectronApplication, content: string) => {
      await focusPost(app, await findPost(app, content));
      await clickMenu(app, '完全に削除...');
    };

    test('付けて「削除」を選ぶと、以後は確認せずに消し、次回起動時も確認しないこと', async ({launch, postsDir}, testInfo) => {
      let app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['a', 'b', 'c']);
      await stubDialog(app, 0);
      await deletePost(app, 'a');
      await expect.poll(() => messages(app)).toEqual([message('post_0.txt')]);
      await expect.poll(() => windowCount(app)).toBe(2);

      await deletePost(app, 'b');
      await expect.poll(() => windowCount(app)).toBe(1);
      expect(fs.existsSync(path.join(postsDir, 'post_1.txt'))).toBe(false);
      expect(await messages(app)).toEqual([message('post_0.txt')]);
      await app.close();

      const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
      expect(status.confirmPermanentDelete).toBe(false);

      app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['c']);
      await stubDialog(app, 0);
      await deletePost(app, 'c');
      await expect.poll(() => windowCount(app)).toBe(0);
      expect(fs.existsSync(path.join(postsDir, 'post_2.txt'))).toBe(false);
      expect(await messages(app)).toEqual([]);
      await app.close();
    });

    test('付けても「キャンセル」を選んだときは、次も確認すること', async ({launch}, testInfo) => {
      const app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['a', 'b', 'c']);
      await stubDialog(app, 1);
      await deletePost(app, 'a');
      await expect.poll(() => messages(app)).toEqual([message('post_0.txt')]);
      await deletePost(app, 'a');
      await expect.poll(() => messages(app)).toEqual([message('post_0.txt'), message('post_0.txt')]);
      expect(await windowCount(app)).toBe(3);
      await app.close();

      const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
      expect(status.confirmPermanentDelete).toBe(true);
    });
  });
});

test.describe('アーカイブ', () => {
  test.use({initialPosts: {'post_0.txt': 'hello', 'memo.md': '# memo'}});

  test('ヘッダーのボタンで、内容を変えずにアーカイブフォルダへ移し、付箋に戻せること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await (await findPost(app, 'hello')).locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(1);

    expect(fs.readdirSync(postsDir).toSorted()).toEqual(['archive', 'memo.md']);
    expect(archivedFiles(postsDir)).toEqual([
      [expect.stringMatching(/^\d{4}-\d{2}-\d{2}_\d{6}_post_0\.txt$/), 'hello']
    ]);

    // アーカイブフォルダから付箋フォルダへ戻すと、付箋として開くこと
    const [[file]] = archivedFiles(postsDir);
    fs.renameSync(path.join(postsDir, 'archive', file), path.join(postsDir, file));
    await expect.poll(() => shownContents(app)).toEqual(['# memo', 'hello']);
  });

  test('メニューの「アーカイブ」は Cmd+W で、未保存の編集も残すこと', async ({app, post: _post, postsDir}) => {
    expect(await menuAccelerator(app, 'アーカイブ')).toBe('CmdOrCtrl+W');
    await expect.poll(() => windowCount(app)).toBe(2);
    const target = await findPost(app, 'hello');
    await target.locator('#editor').fill('edited');
    await focusPost(app, target);
    await clickMenu(app, 'アーカイブ');

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(archivedFiles(postsDir)).toEqual([[expect.stringMatching(/_post_0\.txt$/), 'edited']]);
  });

  test('同じ名前のファイルがアーカイブフォルダにあるときは、上書きせずに番号を付けること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    // 日時が必ず重なるよう、アプリの時計を止める
    await app.evaluate(() => {
      const fixed = new Date(2026, 11, 27, 10, 30, 0).getTime();
      globalThis.Date = class extends Date {
        constructor() {
          super(fixed);
        }
      } as DateConstructor;
    });
    fs.mkdirSync(path.join(postsDir, 'archive'));
    fs.writeFileSync(path.join(postsDir, 'archive', '2026-12-27_103000_post_0.txt'), 'old');
    fs.writeFileSync(path.join(postsDir, 'archive', '2026-12-27_103000_post_0-2.txt'), 'old2');
    await (await findPost(app, 'hello')).locator('.fa-archive').click();

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(Object.fromEntries(archivedFiles(postsDir))).toEqual({
      '2026-12-27_103000_post_0.txt': 'old',
      '2026-12-27_103000_post_0-2.txt': 'old2',
      '2026-12-27_103000_post_0-3.txt': 'hello'
    });
  });

  test('内容が空の付箋はアーカイブフォルダに残さず、ファイルを消すこと', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    fs.writeFileSync(path.join(postsDir, 'post_0.txt'), '');
    await expect.poll(() => shownContents(app)).toEqual(['', '# memo']);
    await focusPost(app, await findPost(app, ''));
    await clickMenu(app, 'アーカイブ');

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.readdirSync(postsDir)).toEqual(['memo.md']);
  });

  test('初めてアーカイブしたときだけ見返し方を知らせ、そこからアーカイブを開けること', async ({launch, postsDir}, testInfo) => {
    // お知らせで「アーカイブを開く」を選んだことにし、出たメッセージと開こうとしたパスを記録する
    const stubNotice = (app: ElectronApplication) => app.evaluate(({dialog, shell}) => {
      const log: string[] = [];
      Reflect.set(globalThis, 'log', log);
      Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
        log.push(options.message);
        return Promise.resolve({response: options.buttons?.indexOf('アーカイブを開く'), checkboxChecked: false});
      }});
      Object.assign(shell, {openPath: (fullPath: string) => {
        log.push(fullPath.replace(/^.*[\\/]/, ''));
        return Promise.resolve('');
      }});
    });
    const log = (app: ElectronApplication) => app.evaluate(() => Reflect.get(globalThis, 'log'));

    // 空の付箋を片付けただけでは知らせない
    fs.writeFileSync(path.join(postsDir, 'empty.txt'), '');
    let app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['', '# memo', 'hello']);
    await stubNotice(app);
    await (await findPost(app, '')).locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(2);
    expect(await log(app)).toEqual([]);

    await (await findPost(app, 'hello')).locator('.fa-archive').click();
    await expect.poll(() => log(app)).toEqual(['アーカイブしました。', 'archive']);
    // 終了を待たずに、すぐ保存する
    await expect.poll(() => readStatus(testInfo)?.archiveNoticeShown).toBe(true);
    await app.close();
    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(status.archiveNoticeShown).toBe(true);

    // 次回起動時も知らせない
    app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['# memo']);
    await stubNotice(app);
    await (await findPost(app, '# memo')).locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(0);
    expect(await log(app)).toEqual([]);
    await app.close();
  });

  test.describe('アーカイブフォルダを作れないとき', () => {
    // 同じ名前のファイルがあると、フォルダを作れない
    test.use({initialPosts: {'post_0.txt': 'hello', archive: 'file'}});

    test('付箋を閉じずにダイアログで知らせること', async ({app, post: _post, postsDir}) => {
      await expect.poll(() => windowCount(app)).toBe(2);
      await app.evaluate(({dialog}) => {
        Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
          Reflect.set(globalThis, 'message', options.message);
          return Promise.resolve({response: 0, checkboxChecked: false});
        }});
      });
      await (await findPost(app, 'hello')).locator('.fa-archive').click();

      await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'message')))
        .toBe('「post_0.txt」をアーカイブできませんでした。');
      expect(await windowCount(app)).toBe(2);
      expect(fs.readFileSync(path.join(postsDir, 'post_0.txt'), 'utf8')).toBe('hello');
    });
  });

  test('アプリのメニューの「アーカイブを開く」は、フォルダがなければ作ってから開くこと', async ({app, post: _post, postsDir}) => {
    await app.evaluate(({Menu, shell}) => {
      // 本物の Finder は開かず、開こうとしたパスを記録する
      Object.assign(shell, {openPath: (fullPath: string) => {
        Reflect.set(globalThis, 'openedPath', fullPath);
        return Promise.resolve('');
      }});
      Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label === 'アーカイブを開く')?.click();
    });
    const opened = await app.evaluate(() => Reflect.get(globalThis, 'openedPath') as string);
    expect(fs.realpathSync(opened)).toBe(fs.realpathSync(path.join(postsDir, 'archive')));
  });
});

test.describe('アーカイブから戻す', () => {
  test.use({initialPosts: {'post_0.txt': 'hello', 'memo.md': '# memo'}});

  // アーカイブフォルダにファイルを置く
  const putArchives = (postsDir: string, files: Record<string, string | Uint8Array>) => {
    fs.mkdirSync(path.join(postsDir, 'archive'), {recursive: true});
    for (const [file, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(postsDir, 'archive', file), content);
    }
  };
  const empty = ['アーカイブはありません', 'アーカイブを開く'];

  test('アーカイブした付箋がメニューに出て、選ぶと元の名前で付箋に戻ること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    expect(await restoreLabels(app)).toEqual(empty);

    await (await findPost(app, '# memo')).locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(1);
    const labels = await restoreLabels(app);
    expect(labels).toEqual([expect.stringMatching(/^memo — \d+\/\d+ \d+:\d{2}$/), 'アーカイブを開く']);

    await clickRestore(app, 'memo — ');
    await expect.poll(() => shownContents(app)).toEqual(['# memo', 'hello']);
    expect(fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe('# memo');
    expect(archivedFiles(postsDir)).toEqual([]);
    expect(await restoreLabels(app)).toEqual(empty);
    // フォルダ監視の 'add' が遅れて届いても二重に開かないこと
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await windowCount(app)).toBe(2);
  });

  test('新しい順に 10 件まで、内容の最初の行と日時を出すこと', async ({launch, postsDir}) => {
    const year = new Date().getFullYear();
    putArchives(postsDir, {
      [`${year}-02-03_090500_a.md`]: '\n- [ ] 牛乳 & 卵を買う\n- [ ] 次',
      [`${year}-02-02_100000_b.md`]: '## あいうえおかきくけこさしすせそたちつてとな',
      [`${year}-02-01_100000_c.txt`]: '\n\n',
      '2020-12-31_235900_d.txt': '去年より前',
      // 付箋にならないファイルと、アプリが付ける形ではない名前は出さない
      [`${year}-02-04_100000_e.png`]: Buffer.from([0x89, 0x00]),
      'メモ.txt': 'x',
      ...Object.fromEntries(Array.from({length: 8}, (_, i) => [`2019-01-0${i + 1}_000000_old.txt`, `old${i + 1}`]))
    });
    const app = await launch();
    await app.firstWindow();
    await expect.poll(() => restoreLabels(app)).toEqual([
      '牛乳 && 卵を買う — 2/3 9:05',
      'あいうえおかきくけこさしすせそたちつてと… — 2/2 10:00',
      'c.txt — 2/1 10:00',
      '去年より前 — 2020/12/31 23:59',
      ...[8, 7, 6, 5, 4, 3].map((i) => `old${i} — 2019/1/${i} 0:00`),
      'アーカイブを開く'
    ]);
    await app.close();
  });

  test('同じ名前の付箋があるときは、上書きせずに別の名前で戻すこと', async ({launch, postsDir}) => {
    putArchives(postsDir, {
      '2020-01-01_000000_post_0.md': 'archived post',
      '2020-01-02_000000_memo.md': 'archived memo'
    });
    const app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['# memo', 'hello']);
    await clickRestore(app, 'archived post');
    await clickRestore(app, 'archived memo');
    await expect.poll(() => shownContents(app)).toEqual(['# memo', 'archived memo', 'archived post', 'hello']);
    // post_0.txt があるので番号 0 は使わない
    expect(fs.readdirSync(postsDir).toSorted()).toEqual(['archive', 'memo-2.md', 'memo.md', 'post_0.txt', 'post_1.md']);
    expect(fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe('# memo');
    await app.close();
  });

  test('表示の上限に達しているときは戻さず、ダイアログで知らせること', async ({launch, postsDir}, testInfo) => {
    putArchives(postsDir, {'2020-01-01_000000_old.txt': 'old'});
    const app = await launchWithMax(launch, testInfo.outputPath('user-data'), 2);
    await expect.poll(() => windowCount(app)).toBe(2);
    await app.evaluate(({dialog}) => {
      Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
        Reflect.set(globalThis, 'message', options.message);
        return Promise.resolve({response: 0, checkboxChecked: false});
      }});
    });
    await clickRestore(app, 'old');
    expect(await app.evaluate(() => Reflect.get(globalThis, 'message'))).toBe('表示できる付箋は 2 枚までです。');
    expect(await windowCount(app)).toBe(2);
    expect(archivedFiles(postsDir)).toEqual([['2020-01-01_000000_old.txt', 'old']]);
    await app.close();
  });

  test('アーカイブフォルダを外から変えると、メニューにも反映すること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    putArchives(postsDir, {'2020-01-01_000000_a.txt': 'secret'});
    await expect.poll(() => restoreLabels(app)).toEqual(['secret — 2020/1/1 0:00', 'アーカイブを開く']);
    fs.unlinkSync(path.join(postsDir, 'archive', '2020-01-01_000000_a.txt'));
    await expect.poll(() => restoreLabels(app)).toEqual(empty);
  });

  test('アーカイブフォルダに置いたファイルがすぐに消えても、メニューに残さないこと', async ({launch, postsDir}) => {
    putArchives(postsDir, {'2020-01-01_000000_old.txt': 'old'});
    const app = await launch();
    await expect.poll(() => restoreLabels(app)).toEqual(['old — 2020/1/1 0:00', 'アーカイブを開く']);
    await app.evaluate(({Menu}) => {
      const item = Menu.getApplicationMenu()?.items.find((menu) => menu.label === 'ファイル')?.submenu?.items
        .find((menu) => menu.label === 'アーカイブから戻す')?.submenu?.items[0];
      Reflect.set(globalThis, 'oldItem', item);
    });
    // 消したことがメニューに出れば、監視の準備は終わっていて、メニューを作り直す予定も残っていない
    fs.unlinkSync(path.join(postsDir, 'archive', '2020-01-01_000000_old.txt'));
    await expect.poll(() => restoreLabels(app)).toEqual(empty);

    // 監視のイベントより先に「置く → メニューに載る → 消す」が終わるよう、メインプロセスで続けて行う。
    // もうないファイルの項目を選ぶと、戻すのに失敗したあと、その場でメニューが作り直される
    const labels = await app.evaluate(({Menu}, file) => {
      const {writeFileSync, unlinkSync} = process.getBuiltinModule('fs');
      writeFileSync(file, 'secret');
      (Reflect.get(globalThis, 'oldItem') as Electron.MenuItem).click();
      const shown = Menu.getApplicationMenu()?.items.find((menu) => menu.label === 'ファイル')?.submenu?.items
        .find((menu) => menu.label === 'アーカイブから戻す')?.submenu?.items.map((menu) => menu.label);
      unlinkSync(file);
      return shown;
    }, path.join(postsDir, 'archive', '2020-01-02_000000_a.txt'));
    expect(labels).toContain('secret — 2020/1/2 0:00');
    await expect.poll(() => restoreLabels(app)).toEqual(empty);
    await app.close();
  });
});

test.describe('右クリックメニュー', () => {
  test.use({initialPosts: {'post_0.txt': 'hello', 'memo.md': '# memo'}});

  const editLabels = ['カット', 'コピー', 'ペースト'];
  const postLabels = ['付箋の色', 'フォント...', 'アーカイブ', '完全に削除...'];

  test('入力欄では編集の項目も出し、「アーカイブ」は右クリックした付箋を対象にすること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const target = await findPost(app, 'hello');
    // フォーカスのある付箋ではなく、右クリックした付箋が対象になること
    await focusPost(app, await findPost(app, '# memo'));
    await target.locator('#editor').click({button: 'right'});
    await expect.poll(() => contextMenuLabels(app)).toEqual([...editLabels, ...postLabels]);
    expect(await app.evaluate((_electron, labels) => {
      const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu | undefined;
      return labels.map((label) => menu?.items.find((item) => item.label === label)?.accelerator ?? null);
    }, postLabels)).toEqual([null, null, 'CmdOrCtrl+W', 'Shift+CmdOrCtrl+D']);

    await clickContextMenu(app, 'アーカイブ');
    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.readdirSync(postsDir).toSorted()).toEqual(['archive', 'memo.md']);
    expect(archivedFiles(postsDir)).toEqual([[expect.stringMatching(/_post_0\.txt$/), 'hello']]);
  });

  test('プレビューでは編集に切り替えずにメニューを出し、「アーカイブ」でアーカイブすること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const target = await findPost(app, '# memo');
    // 文字の上で右クリックすると macOS では単語が選択されるので、余白を押す
    await target.locator('.preview').click({button: 'right', position: {x: 100, y: 140}});
    await expect.poll(() => contextMenuLabels(app)).toEqual(postLabels);
    await expect(target.locator('.preview')).toBeVisible();

    await clickContextMenu(app, 'アーカイブ');
    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.readdirSync(postsDir).toSorted()).toEqual(['archive', 'post_0.txt']);
    expect(archivedFiles(postsDir)).toEqual([[expect.stringMatching(/_memo\.md$/), '# memo']]);
  });

  test('編集中の Markdown の付箋では「プレビューモード」を Esc と一緒に出し、選ぶと保存してプレビューにすること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const target = await findPost(app, '# memo');
    await target.locator('.preview').click();
    const editor = target.locator('#editor');
    await editor.fill('');
    await editor.click({button: 'right'});
    // 内容が空のときは出さない
    await expect.poll(() => contextMenuLabels(app)).toEqual([...editLabels, ...postLabels]);

    await editor.fill('## 変えた');
    await editor.click({button: 'right'});
    await expect.poll(() => contextMenuLabels(app)).toEqual([...editLabels, 'プレビューモード', ...postLabels]);
    expect(await app.evaluate(() => {
      const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu | undefined;
      return menu?.items.find((item) => item.label === 'プレビューモード')?.accelerator;
    })).toBe('Esc');

    await clickContextMenu(app, 'プレビューモード');
    await expect(target.locator('.preview h2')).toHaveText('変えた');
    await expect.poll(() => fs.readFileSync(path.join(postsDir, 'memo.md'), 'utf8')).toBe('## 変えた');
    await target.keyboard.press('Enter');
    await expect(editor).toBeFocused();
  });

  test('「完全に削除」は確認してから、アーカイブに残さずに消すこと', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    await app.evaluate(({dialog}) => {
      Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
        Reflect.set(globalThis, 'message', options.message);
        return Promise.resolve({response: 0, checkboxChecked: false});
      }});
    });
    await (await findPost(app, 'hello')).locator('#editor').click({button: 'right'});
    await expect.poll(() => contextMenuLabels(app)).toContain('完全に削除...');
    await clickContextMenu(app, '完全に削除...');

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(await app.evaluate(() => Reflect.get(globalThis, 'message'))).toBe('「post_0.txt」を完全に削除しますか？');
    expect(fs.readdirSync(postsDir)).toEqual(['memo.md']);
  });
});

test('新しく作った付箋は Markdown のプレビューで表示し、ファイル名は出さずに Markdown マークだけを出すこと', async ({app, post, postsDir}) => {
  const newWindow = app.waitForEvent('window');
  await post.locator('.fa-plus').click();
  const added = await newWindow;

  const editor = added.locator('#editor');
  await editor.fill('# 見出し');
  await editor.blur();
  await expect(added.locator('.preview h1')).toHaveText('見出し');
  await expect(added.locator('.file-name')).toHaveText('');
  await expect(added.locator('.markdown-icon')).toBeVisible();
  await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_1.md'), 'utf8')).toBe('# 見出し');
});

test.describe('状態の保存', () => {
  test.use({initialPosts: {'post_0.txt': 'a', 'post_1.txt': 'b'}});

  test('ウィンドウの位置とサイズが次回起動時に復元され、消えた付箋の状態は捨てられること', async ({launch, postsDir}, testInfo) => {
    const bounds = {x: 120, y: 140, width: 260, height: 300};

    const first = await launch();
    await first.firstWindow();
    await expect.poll(() => windowCount(first)).toBe(2);
    await first.evaluate(({BrowserWindow}, b) => {
      BrowserWindow.getAllWindows().forEach((w) => w.setBounds(b));
    }, bounds);
    // 拡大率が 100% 以外の Windows では setBounds() の時点で 1px ずれるので、閉じる前に測った値と比べる
    const measured = await first.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().map((w) => w.getBounds()));
    await first.close();

    // 終了中に付箋を1枚消しておく
    fs.unlinkSync(path.join(postsDir, 'post_1.txt'));

    const second = await launch();
    await second.firstWindow();
    await expect.poll(() => second.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().map((w) => w.getBounds()))).toEqual([measured[0]]);
    await second.close();

    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(Object.keys(status.posts)).toEqual(['post_0.txt']);
  });

  test('閉じた付箋の状態は捨てられ、同じ名前で作り直した付箋に引き継がれないこと', async ({launch}, testInfo) => {
    const app = await launch();
    await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(2);
    await app.evaluate(({BrowserWindow}) => {
      BrowserWindow.getAllWindows().forEach((w) => w.setBounds({x: 120, y: 140, width: 260, height: 300}));
    });

    await expect.poll(() => shownContents(app)).toEqual(['a', 'b']);

    // post_0.txt をアーカイブしてから新しい付箋を作ると、空いた番号 0 の post_0.md が使われる
    const post0 = await findPost(app, 'a');
    await post0.locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(1);
    const newWindow = app.waitForEvent('window');
    await app.evaluate(({Menu}) => {
      Menu.getApplicationMenu()?.items.find((item) => item.label === 'ファイル')?.submenu?.items
        .find((item) => item.label === '新しい付箋')?.click();
    });
    const created = await newWindow;
    await expect(created.locator('#editor')).toHaveValue('');
    expect(await sizes(app)).toEqual([[200, 200], [260, 300]]);
    await app.close();

    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(Object.keys(status.posts).toSorted()).toEqual(['post_0.md', 'post_1.txt']);
    expect(status.posts['post_0.md'].bounds.width).not.toBe(260);
  });
});

test.describe('付箋の色', () => {
  const COLORS = ['山吹色', '薄ピンク', '薄水色', '薄紫', '薄緑'];
  const PINK = 'rgb(253, 228, 233)';
  const YELLOW = 'rgb(253, 252, 193)';
  const BLUE = 'rgb(219, 238, 250)';
  const MARKDOWN = '> 引用\n\n`code`\n\n| a |\n|---|\n| b |';
  test.use({initialPosts: {'post_0.txt': 'a', 'memo.md': MARKDOWN}});

  // 付箋を右クリックして、「付箋の色」のサブメニューの [項目名, チェック] を返す
  const openColorMenu = async (app: ElectronApplication, page: Page) => {
    await app.evaluate(() => Reflect.set(globalThis, 'contextMenu', undefined));
    await page.locator('.body').click({button: 'right', position: {x: 100, y: 140}});
    await expect.poll(() => contextMenuLabels(app)).toContain('付箋の色');
    return app.evaluate(() => {
      const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu;
      return menu.items.find((item) => item.label === '付箋の色')?.submenu?.items.map((item) => [item.label, item.checked]);
    });
  };
  const chooseColor = async (app: ElectronApplication, page: Page, label: string) => {
    await openColorMenu(app, page);
    await app.evaluate((_electron, name) => {
      const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu;
      menu.items.find((item) => item.label === '付箋の色')?.submenu?.items.find((item) => item.label === name)?.click();
    }, label);
  };
  const checkedOnly = (label: string) => COLORS.map((name) => [name, name === label]);
  const expectColor = (page: Page, color: string) => expect(page.locator('#editor')).toHaveCSS('background-color', color);
  const writeStatus = (testInfo: TestInfo, status: unknown) => {
    fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
    fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify(status));
  };

  test('右クリックした付箋だけが変わり、チェックが移り、ファイルと編集中の内容は変わらないこと', async ({app, post: _post, postsDir}, testInfo) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const target = await findPost(app, 'a');
    const other = await findPost(app, MARKDOWN);
    const file = path.join(postsDir, 'post_0.txt');
    const {mtimeMs} = fs.statSync(file);
    expect(await openColorMenu(app, target)).toEqual(checkedOnly('山吹色'));

    await target.locator('#editor').fill('編集中');
    // フォーカスのある付箋ではなく、右クリックした付箋が対象になること
    await focusPost(app, other);
    await chooseColor(app, target, '薄ピンク');
    await expectColor(target, PINK);
    await expectColor(other, YELLOW);
    await expect(target.locator('#editor')).toHaveValue('編集中');
    expect(fs.readFileSync(file, 'utf8')).toBe('a');
    expect(fs.statSync(file).mtimeMs).toBe(mtimeMs);
    // 終了を待たずに、すぐ保存する
    await expect.poll(() => readStatus(testInfo)?.posts?.['post_0.txt']?.color).toBe('pink');
    expect(await openColorMenu(app, target)).toEqual(checkedOnly('薄ピンク'));
    expect(await openColorMenu(app, other)).toEqual(checkedOnly('山吹色'));
  });

  test('ヘッダーとプレビューの色もそろい、隠れているボタンは色を変えた直後も見えないこと', async ({app, post: _post}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const page = await findPost(app, MARKDOWN);
    const styles = () => page.evaluate(`(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return [style('.header').backgroundColor, style('.file-label').color, style('.preview').backgroundColor,
        style('.preview blockquote').borderLeftColor, style('.preview td').borderTopColor, style('.preview code').backgroundColor];
    })()`);
    await expect(page.locator('.preview td')).toHaveText('b');
    expect(await styles()).toEqual(['rgb(248, 247, 182)', 'rgb(160, 158, 104)', 'rgb(253, 252, 193)',
      'rgb(226, 224, 160)', 'rgb(226, 224, 160)', 'rgb(244, 242, 176)']);
    await chooseColor(app, page, '薄水色');
    await expectColor(page, BLUE);
    expect(await styles()).toEqual(['rgb(203, 228, 245)', 'rgb(95, 139, 165)', 'rgb(219, 238, 250)',
      'rgb(175, 208, 229)', 'rgb(175, 208, 229)', 'rgb(204, 227, 242)']);
    // 隠しているボタンは透明なので、背景が変わっても見えない
    await page.mouse.move(-10, -10);
    await expect(page.locator('.fa-plus')).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
    await page.locator('.body').hover();
    await expect(page.locator('.fa-plus')).toHaveCSS('color', 'rgb(146, 146, 146)');
  });

  test('設定で選んだ色は状態がない付箋だけに使い、付箋の色と一緒に次回起動時も引き継ぐこと', async ({launch, postsDir}, testInfo) => {
    const first = await launch();
    await expect.poll(async () => (await shownContents(first)).length).toBe(2);
    await stubContextMenu(first);
    // 一度も動かしていない、位置・サイズの記録がない付箋の色も残ること
    await chooseColor(first, await findPost(first, 'a'), '薄ピンク');
    const settings = await openSettings(first);
    await settings.getByRole('radio', {name: '薄水色'}).check();
    await expect.poll(() => readStatus(testInfo)?.newPostColor).toBe('blue');
    await expectColor(await findPost(first, MARKDOWN), YELLOW);

    // アプリで作った Markdown とテキストの付箋と、外から追加したファイル
    for (const add of [
      () => clickMenu(first, '新しい付箋'),
      () => clickMenu(first, '新しいテキストの付箋'),
      async () => fs.writeFileSync(path.join(postsDir, 'outside.txt'), 'outside')
    ]) {
      const opened = first.waitForEvent('window');
      await add();
      await expectColor(await opened, BLUE);
    }
    await expectColor(await findPost(first, 'a'), PINK);
    await first.close();

    const second = await launch();
    await expect.poll(async () => (await shownContents(second)).length).toBe(5);
    await expectColor(await findPost(second, 'a'), PINK);
    await expectColor(await findPost(second, MARKDOWN), YELLOW);
    await expectColor(await findPost(second, 'outside'), BLUE);
    await expect((await openSettings(second)).getByRole('radio', {name: '薄水色'})).toBeChecked();
    await second.close();
  });

  test('アーカイブすると色を捨て、戻すと新しい付箋の色で開くこと', async ({app, post: _post}) => {
    await expect.poll(() => windowCount(app)).toBe(2);
    await stubContextMenu(app);
    const target = await findPost(app, 'a');
    await chooseColor(app, target, '薄ピンク');
    await expectColor(target, PINK);
    await target.locator('.fa-archive').click();
    await expect.poll(() => windowCount(app)).toBe(1);
    const restored = app.waitForEvent('window');
    await clickRestore(app, 'a — ');
    await expectColor(await restored, YELLOW);
  });

  test('色の記録がない状態や正しくない値は山吹色にし、状態がない付箋だけ新しい付箋の色にすること', async ({launch, postsDir}, testInfo) => {
    fs.writeFileSync(path.join(postsDir, 'bad.txt'), 'bad');
    fs.writeFileSync(path.join(postsDir, 'none.txt'), 'none');
    const bounds = {x: 120, y: 140, width: 260, height: 300};
    writeStatus(testInfo, {folder: postsDir, newPostColor: 'blue', posts: {
      'post_0.txt': {bounds, autoResize: false},
      'memo.md': {bounds: {}, autoResize: false},
      'bad.txt': {bounds, autoResize: false, color: 'nosuchcolor'}
    }});
    const app = await launch();
    await expect.poll(async () => (await shownContents(app)).length).toBe(4);
    for (const [content, color] of [['a', YELLOW], [MARKDOWN, YELLOW], ['bad', YELLOW], ['none', BLUE]]) {
      await expectColor(await findPost(app, content), color);
    }
    await app.close();
  });

  test('新しい付箋の色が正しくない値なら山吹色にし、表示待ちの付箋の色は残すこと', async ({launch, postsDir}, testInfo) => {
    writeStatus(testInfo, {folder: postsDir, maxPosts: 1, newPostColor: 1, posts: {'memo.md': {bounds: {}, autoResize: false, color: 'pink'}}});
    // memo.md を古くして、表示待ちにする
    fs.utimesSync(path.join(postsDir, 'memo.md'), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['a']);
    await expectColor(await findPost(app, 'a'), YELLOW);
    await app.close();
    expect(readStatus(testInfo)?.newPostColor).toBe('yellow');
    expect(readStatus(testInfo)?.posts?.['memo.md']?.color).toBe('pink');
  });
});

// 最初に開いた付箋にフォーカスを当てる（メニューの削除はフォーカスのある付箋が対象）
const focusFirstWindow = (app: ElectronApplication) =>
  app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]?.focus());

// その付箋にフォーカスを当てる（メニューのアーカイブはフォーカスのある付箋が対象）
const focusPost = async (app: ElectronApplication, page: Page) =>
  (await app.browserWindow(page)).evaluate((window) => window.focus());

// 右クリックメニューを実際には出さず、出そうとしたメニューを記録するだけにする
const stubContextMenu = (app: ElectronApplication) => app.evaluate(({Menu}) => {
  Menu.prototype.popup = function (this: Electron.Menu) {
    Reflect.set(globalThis, 'contextMenu', this);
  };
});
const contextMenuLabels = (app: ElectronApplication) => app.evaluate(() => {
  const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu | undefined;
  return menu?.items.filter((item) => item.type !== 'separator').map((item) => item.label);
});
const clickContextMenu = (app: ElectronApplication, label: string) => app.evaluate((_electron, name) => {
  const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu | undefined;
  menu?.items.find((item) => item.label === name)?.click();
}, label);

// アーカイブフォルダのファイルの [名前, 内容]
const archivedFiles = (postsDir: string): [string, string][] => {
  const dir = path.join(postsDir, 'archive');
  return fs.readdirSync(dir).map((file) => [file, fs.readFileSync(path.join(dir, file), 'utf8')]);
};

// 「アーカイブから戻す」のサブメニューの項目
const restoreLabels = (app: ElectronApplication) => app.evaluate(({Menu}) =>
  Menu.getApplicationMenu()?.items.find((item) => item.label === 'ファイル')?.submenu?.items
    .find((item) => item.label === 'アーカイブから戻す')?.submenu?.items
    .filter((item) => item.type !== 'separator').map((item) => item.label));
const clickRestore = (app: ElectronApplication, prefix: string) => app.evaluate(({Menu}, start) => {
  Menu.getApplicationMenu()?.items.find((item) => item.label === 'ファイル')?.submenu?.items
    .find((item) => item.label === 'アーカイブから戻す')?.submenu?.items
    .find((item) => item.label.startsWith(start))?.click();
}, prefix);

// ファイルメニューの項目を押す
const clickMenu = (app: ElectronApplication, label: string) =>
  app.evaluate(({Menu}, name) => {
    Menu.getApplicationMenu()?.items.find((item) => item.label === 'ファイル')?.submenu?.items
      .find((item) => item.label === name)?.click();
  }, label);

// ファイルメニューの項目のショートカット
const menuAccelerator = (app: ElectronApplication, label: string) =>
  app.evaluate(({Menu}, name) => Menu.getApplicationMenu()?.items.find((item) => item.label === 'ファイル')
    ?.submenu?.items.find((item) => item.label === name)?.accelerator, label);

// 付箋の画面（設定の画面などは除く）
const postPages = (app: ElectronApplication) =>
  app.windows().filter((page) => !/\/(settings|menu|font)\.html$/.test(page.url()));

// 内容が content の付箋の画面を探す
const findPost = async (app: ElectronApplication, content: string) => {
  const pages = postPages(app);
  const contents = await Promise.all(pages.map((page) => page.locator('#editor').inputValue()));
  const page = pages[contents.indexOf(content)];
  if (!page) {
    throw new Error(`内容が ${content} の付箋がありません`);
  }
  return page;
};

// 開いている付箋のウィンドウサイズ（並びは問わないので並べ替えて返す）
const sizes = (app: ElectronApplication) => app.evaluate(({BrowserWindow}) =>
  BrowserWindow.getAllWindows().map((w) => w.getSize()).toSorted((a, b) => a[0] - b[0]));

// アプリのメニューの項目
const appMenuItem = (app: ElectronApplication, label: string) => app.evaluate(({Menu}, name) => {
  const item = Menu.getApplicationMenu()?.items[0].submenu?.items.find((menuItem) => menuItem.label === name);
  return item ? {accelerator: item.accelerator} : null;
}, label);

// 起動中の状態ファイルを読む。まだ書き込んでいないときは null
const readStatus = (testInfo: TestInfo): Partial<AppStatus> | null => {
  try {
    return JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
  } catch {
    return null;
  }
};

// 起動する前に、状態ファイルを置いておく。folder がないと posts は捨てられるので、既定の付箋フォルダを入れる
const writeStatus = (testInfo: TestInfo, status: object) => {
  fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
  fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'),
    JSON.stringify({folder: testInfo.outputPath('app', 'posts'), ...status}));
};

// アプリのメニューの「設定...」で設定の画面を開く（まだ開いていないとき用）
const openSettings = async (app: ElectronApplication) => {
  const opened = app.waitForEvent('window');
  await app.evaluate(({Menu}) => {
    Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label === '設定...')?.click();
  });
  const page = await opened;
  await page.locator('#confirm-permanent-delete').waitFor();
  return page;
};

// 付箋の右クリックメニューの「フォント...」で、フォントを選ぶ画面を開く（その付箋でまだ開いていないとき用）
const openFont = async (app: ElectronApplication, post: Page) => {
  await stubContextMenu(app);
  await app.evaluate(() => Reflect.deleteProperty(globalThis, 'contextMenu'));
  const preview = post.locator('.preview');
  const target = await preview.isVisible() ? preview : post.locator('#editor');
  await target.click({button: 'right'});
  await expect.poll(() => contextMenuLabels(app)).toContain('フォント...');
  const opened = app.waitForEvent('window');
  await clickContextMenu(app, 'フォント...');
  const page = await opened;
  await page.locator('#font-size').waitFor();
  return page;
};

// 画面で選ばれているフォントの [種類, 大きさ]。種類は「標準」なら空文字
const selectedFont = (page: Page) => Promise.all([
  page.locator('#font-family').inputValue(), page.locator('#font-size').inputValue()
]);

// 一覧から、標準以外のフォントを 1 つ選んで、その名前を返す。入っているフォントは環境で違うので、名前は決めない
const pickFamily = async (page: Page) => {
  const options = page.locator('#font-family option');
  await expect.poll(() => options.count()).toBeGreaterThan(1);
  const family = await options.nth(1).getAttribute('value') ?? '';
  await page.locator('#font-family').selectOption(family);
  return family;
};

// 要素に付いている CSS の値
const cssValue = (post: Page, selector: string, name: string) => post.locator(selector).first().evaluate((el, property) =>
  el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(property) ?? '', name);

// 要素に付いているフォントの {種類, 大きさ}。種類は先頭の名前だけにし、大きさは px の数にする
const fontOf = async (post: Page, selector: string) => ({
  family: (await cssValue(post, selector, 'font-family')).split(',')[0].replaceAll('"', ''),
  size: parseFloat(await cssValue(post, selector, 'font-size'))
});
const STANDARD_FAMILY = 'Hiragino Kaku Gothic ProN';

// フォルダ選択ダイアログの代わりに dir を返すようにして、設定の画面の「変更...」を押す
const selectFolderInSettings = async (app: ElectronApplication, settings: Page, dir: string) => {
  await app.evaluate(({dialog}, folder) => {
    dialog.showOpenDialog = () => Promise.resolve({canceled: false, filePaths: [folder]});
  }, dir);
  await settings.locator('#select-folder').click();
};

test('「markit について」でバージョンを見せ、ボタンを押したときだけ Web サイトを開くこと', async ({app, post: _post, appDir}) => {
  const {version} = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')) as {version: string};
  await recordOpenExternal(app);

  // ダイアログで button を押したことにして「markit について」を選び、ダイアログの内容を返す
  const showAbout = (button: string) => app.evaluate(async ({dialog, Menu}, name) => {
    let shown: Electron.MessageBoxOptions | undefined;
    Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
      shown = options;
      return Promise.resolve({response: options.buttons?.indexOf(name) ?? -1, checkboxChecked: false});
    }});
    Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label === 'markit について')?.click();
    // ボタンを押した後の処理が終わるのを待つ
    await new Promise((resolve) => setTimeout(resolve, 0));
    return shown;
  }, button);

  expect(await showAbout('OK')).toMatchObject({
    message: 'markit',
    detail: `バージョン ${version}\nhttps://nakahashi.github.io/markit/`,
    buttons: ['OK', 'Web サイトを開く']
  });
  expect(await openedUrls(app)).toEqual([]);

  await showAbout('Web サイトを開く');
  expect(await openedUrls(app)).toEqual(['https://nakahashi.github.io/markit/']);
});

test.describe('更新を確認', () => {
  // GitHub の応答とダイアログを差し替えて「更新を確認...」を選び、出たダイアログの内容を返す。
  // version がなければ、接続できないことにする。button は押したことにするボタン
  const check = (app: ElectronApplication, version: string | null, button: string) =>
    app.evaluate(async ({dialog, Menu, net}, args) => {
      // macOS ではアプリ名のメニュー、Windows ではトレイのメニューにある
      const menuItems = () => (process.platform === 'darwin' ? Menu.getApplicationMenu()?.items[0].submenu : globalThis.trayMenu)?.items ?? [];
      const labels = () => menuItems().map(({label, enabled}) => ({label, enabled}));
      const shown: Pick<Electron.MessageBoxOptions, 'message' | 'detail' | 'buttons'>[] = [];
      const urls: string[] = [];
      Object.assign(net, {fetch: async (url: string) => {
        urls.push(url);
        if (!args.version) {
          throw new Error('net::ERR_INTERNET_DISCONNECTED');
        }
        return Response.json({
          tag_name: `v${args.version}`,
          assets: ['markit-mac-arm64.dmg', 'markit-win-x64.zip'].map((name) => ({name, size: 1, digest: `sha256:${'0'.repeat(64)}`}))
        });
      }});
      Object.assign(dialog, {showMessageBox: async ({message, detail, buttons, cancelId}: Electron.MessageBoxOptions) => {
        shown.push({message, detail, buttons});
        const index = buttons?.indexOf(args.button) ?? -1;
        return {response: index >= 0 ? index : cancelId ?? 0, checkboxChecked: false};
      }});

      menuItems().find((item) => item.label === '更新を確認...')?.click();
      const during = labels().find(({label}) => label.startsWith('更新を'));
      const deadline = Date.now() + 5000;
      while (!labels().some(({label}) => label === '更新を確認...') && Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop -- 終わって項目が元に戻るのを待つ
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return {during, shown, urls, after: labels().find(({label}) => label.startsWith('更新を'))};
    }, {version, button});

  test.skip(!isMac && process.platform !== 'win32', 'macOS と Windows のメニューだけにあるため');

  test('Windows ではトレイのメニューの「markit について」の次に出すこと', async ({app, post: _post}) => {
    test.skip(process.platform !== 'win32', 'Windows のトレイの確認のため');
    const labels = await app.evaluate(() => globalThis.trayMenu?.items.map(({label}) => label) ?? []);
    expect(labels.slice(-3)).toEqual(['markit について', '更新を確認...', '終了']);
  });

  test('最新なら「更新」を出さずに知らせ、確認のあいだは項目を押せなくすること', async ({app, post: _post, appDir}) => {
    const {version} = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')) as {version: string};
    // 選ぶまでは確認しない
    expect(await check(app, version, 'OK')).toEqual({
      during: {label: '更新を確認しています...', enabled: false},
      shown: [{message: 'markit は最新です。', detail: `バージョン ${version}`, buttons: ['OK']}],
      urls: ['https://api.github.com/repos/nakahashi/markit/releases/latest'],
      after: {label: '更新を確認...', enabled: true}
    });
  });

  test('新しい版があれば知らせ、「更新」を選んだときだけダウンロードし、失敗したら知らせること', async ({app, post: _post}, testInfo) => {
    test.skip(process.arch !== (isMac ? 'arm64' : 'x64'), '入れ替えられるのは Apple Silicon 版と Windows の x64 版だけのため');
    // 配布版として動いていることにする。偽のファイルは大きさもハッシュも合わないので、入れ替えには進まない
    await app.evaluate(({app: electronApp}) => {
      Object.defineProperty(electronApp, 'isPackaged', {value: true});
    });
    // Windows では、入れ替えられるフォルダから起動していることにする
    const folder = testInfo.outputPath('installed/markit');
    if (!isMac) {
      fs.mkdirSync(path.join(folder, 'resources'), {recursive: true});
      fs.writeFileSync(path.join(folder, 'markit.exe'), '');
      fs.writeFileSync(path.join(folder, 'resources/markit-files.txt'), 'markit.exe\nresources\nresources/markit-files.txt\n');
      await app.evaluate(({app: electronApp}, exe) => {
        const getPath = electronApp.getPath.bind(electronApp);
        electronApp.getPath = (name) => name === 'exe' ? exe : getPath(name);
      }, path.join(folder, 'markit.exe'));
    }

    const later = await check(app, '999.0.0', 'あとで');
    expect(later.shown).toMatchObject([{message: '新しいバージョンがあります。', buttons: ['更新', 'あとで']}]);
    expect(later.shown[0].detail).toContain('→ 999.0.0');
    expect(later.shown[0].detail).toContain(isMac ? '自動で再起動します' : 'いったん終了します');
    expect(later.urls).toHaveLength(1);

    const updated = await check(app, '999.0.0', '更新');
    expect(updated.urls[1]).toBe(`https://github.com/nakahashi/markit/releases/download/v999.0.0/${isMac ? 'markit-mac-arm64.dmg' : 'markit-win-x64.zip'}`);
    expect(updated.shown[1]).toMatchObject({message: 'markit を更新できませんでした。', detail: expect.stringContaining('壊れています')});
    expect(updated.after).toEqual({label: '更新を確認...', enabled: true});
    if (!isMac) {
      // 作業用のフォルダと記録を残さない
      expect(fs.readdirSync(path.dirname(folder))).toEqual(['markit']);
      expect(fs.existsSync(testInfo.outputPath('user-data/update.json'))).toBe(false);
    }
  });

  test('自動で入れ替えられないときは、ダウンロードページを開くこと', async ({app, post: _post}) => {
    await recordOpenExternal(app);
    const {shown, urls} = await check(app, '999.0.0', 'ダウンロードページを開く');
    expect(shown).toMatchObject([{buttons: ['ダウンロードページを開く', 'あとで']}]);
    expect(urls).toHaveLength(1);
    expect(await openedUrls(app)).toEqual(['https://github.com/nakahashi/markit/releases/latest']);
  });

  test('確認できなかったときは、理由を知らせること', async ({app, post: _post}) => {
    const {shown} = await check(app, null, '閉じる');
    expect(shown).toMatchObject([{message: '更新を確認できませんでした。', detail: expect.stringContaining('ERR_INTERNET_DISCONNECTED')}]);
  });
});

test.describe('設定', () => {
  test('アプリのメニューの「設定...」は Cmd+, で、付箋フォルダと削除の確認の設定を表示すること', async ({app, post: _post, postsDir}) => {
    expect(await appMenuItem(app, '設定...')).toEqual({accelerator: 'CmdOrCtrl+,'});
    // 付箋フォルダの指定は設定の画面へ移したので、メニューにはない
    expect(await appMenuItem(app, '付箋フォルダ指定...')).toBeNull();

    const settings = await openSettings(app);
    await expect(settings).toHaveTitle('設定');
    await expect(settings.locator('#folder')).toHaveText(postsDir);
    await expect(settings.locator('#archive-description')).toHaveText('アーカイブは、この中の archive フォルダに入ります');
    await expect(settings.locator('#confirm-permanent-delete')).toBeChecked();
    await expect(settings.getByRole('radio', {name: '山吹色'})).toBeChecked();
    expect(await windowCount(app)).toBe(2);

    // もう一度開いても、2 枚目は開かない
    await app.evaluate(({Menu}) => {
      Menu.getApplicationMenu()?.items[0].submenu?.items.find((item) => item.label === '設定...')?.click();
    });
    expect(await windowCount(app)).toBe(2);
  });

  test('フォルダ選択をキャンセルしたときは、付箋フォルダを変えないこと', async ({app, post, postsDir}) => {
    const settings = await openSettings(app);
    await app.evaluate(({dialog}) => {
      dialog.showOpenDialog = () => Promise.resolve({canceled: true, filePaths: []});
    });
    await settings.locator('#select-folder').click();

    await expect(settings.locator('#folder')).toHaveText(postsDir);
    await expect(post.locator('#editor')).toHaveValue('hello');
  });

  test('設定の画面で Cmd+W を押すと設定の画面を閉じ、付箋はアーカイブしないこと', async ({app, post: _post, postsDir}) => {
    const settings = await openSettings(app);
    await (await app.browserWindow(settings)).evaluate((window) => window.focus());
    await clickMenu(app, 'アーカイブ');

    await expect.poll(() => windowCount(app)).toBe(1);
    expect(fs.existsSync(path.join(postsDir, 'post_0.txt'))).toBe(true);
  });

  test('新しい付箋のフォントは新しく開く付箋だけに使い、次回起動時も引き継ぐこと', async ({launch, postsDir}) => {
    let app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['hello']);
    let settings = await openSettings(app);
    expect(await selectedFont(settings)).toEqual(['', '14']);
    const family = await pickFamily(settings);
    await settings.locator('#font-size').selectOption('20');

    // アプリで作った .md と .txt、起動中に外から置いたファイルは、設定したフォントになる
    await clickMenu(app, '新しい付箋');
    await clickMenu(app, '新しいテキストの付箋');
    fs.writeFileSync(path.join(postsDir, 'outside.txt'), '起動中');
    await expect.poll(() => shownContents(app)).toEqual(['', '', 'hello', '起動中'].toSorted());
    const fonts = async () => Object.fromEntries(await Promise.all(postPages(app).map(async (page) => {
      const content = await page.locator('#editor').inputValue();
      return [content, await fontOf(page, '#editor')];
    })));
    const changed = {family, size: 20};
    expect(await fonts()).toEqual({'': changed, '起動中': changed, hello: {family: STANDARD_FAMILY, size: 14}});
    await app.close();

    // 止めているあいだに置いたファイルも、設定したフォントになる
    fs.writeFileSync(path.join(postsDir, 'stopped.txt'), '停止中');
    app = await launch();
    await expect.poll(() => shownContents(app)).toEqual(['', '', 'hello', '停止中', '起動中'].toSorted());
    settings = await openSettings(app);
    expect(await selectedFont(settings)).toEqual([family, '20']);
    const before = {'': changed, '起動中': changed, '停止中': changed, hello: {family: STANDARD_FAMILY, size: 14}};
    expect(await fonts()).toEqual(before);

    // 一度開いた付箋は、設定を変えて起動し直しても変わらない
    await settings.locator('#font-family').selectOption('');
    await settings.locator('#font-size').selectOption('10');
    await app.close();
    app = await launch();
    await expect.poll(() => shownContents(app)).toHaveLength(5);
    expect(await fonts()).toEqual(before);
    await app.close();
  });

  test.describe('削除の確認ダイアログ', () => {
    test.use({initialPosts: {'post_0.txt': 'a', 'post_1.txt': 'b'}});

    // 確認ダイアログを差し替え、出たメッセージを記録して、チェックボックスを checked にして「削除」を選んだことにする
    const stubDialog = (app: ElectronApplication, checked: boolean) => app.evaluate(({dialog}, checkboxChecked) => {
      const messages: string[] = [];
      Reflect.set(globalThis, 'messages', messages);
      Object.assign(dialog, {showMessageBox: (_window: unknown, options: Electron.MessageBoxOptions) => {
        messages.push(options.message);
        return Promise.resolve({response: 0, checkboxChecked});
      }});
    }, checked);
    const messages = (app: ElectronApplication) => app.evaluate(() => Reflect.get(globalThis, 'messages'));
    const deletePost = async (app: ElectronApplication, content: string) => {
      await focusPost(app, await findPost(app, content));
      await clickMenu(app, '完全に削除...');
    };

    test('チェックを外すと確認せずに消し、次回起動時も外れたままであること', async ({launch, postsDir}, testInfo) => {
      let app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['a', 'b']);
      let settings = await openSettings(app);
      await settings.locator('#confirm-permanent-delete').uncheck();
      // 終了を待たずに、すぐ保存する
      await expect.poll(() => readStatus(testInfo)?.confirmPermanentDelete).toBe(false);
      await stubDialog(app, false);
      await deletePost(app, 'a');
      await expect.poll(() => fs.existsSync(path.join(postsDir, 'post_0.txt'))).toBe(false);
      expect(await messages(app)).toEqual([]);
      await app.close();

      const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
      expect(status.confirmPermanentDelete).toBe(false);

      app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['b']);
      settings = await openSettings(app);
      await expect(settings.locator('#confirm-permanent-delete')).not.toBeChecked();
      await app.close();
    });

    test('チェックを付け直すと、また確認すること', async ({launch}, testInfo) => {
      fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
      fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify({confirmPermanentDelete: false, posts: {}}));
      const app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['a', 'b']);
      const settings = await openSettings(app);
      await expect(settings.locator('#confirm-permanent-delete')).not.toBeChecked();
      await settings.locator('#confirm-permanent-delete').check();
      // 終了を待たずに、すぐ保存する
      await expect.poll(() => readStatus(testInfo)?.confirmPermanentDelete).toBe(true);
      await stubDialog(app, false);
      await deletePost(app, 'a');
      await expect.poll(() => messages(app)).toEqual(['「post_0.txt」を完全に削除しますか？']);
      await app.close();
    });

    test('確認ダイアログで「今後はこのダイアログを表示しない」を付けると、設定の画面のチェックも外れること', async ({launch}, testInfo) => {
      const app = await launch();
      await expect.poll(() => shownContents(app)).toEqual(['a', 'b']);
      const settings = await openSettings(app);
      await expect(settings.locator('#confirm-permanent-delete')).toBeChecked();
      await stubDialog(app, true);
      await deletePost(app, 'a');
      await expect(settings.locator('#confirm-permanent-delete')).not.toBeChecked();
      // 終了を待たずに、すぐ保存する
      await expect.poll(() => readStatus(testInfo)?.confirmPermanentDelete).toBe(false);
      await app.close();
    });
  });
});

test.describe('フォント', () => {
  const MEMO = '# 見出し\n\n本文 `code`\n\n```\nblock\n```';
  test.use({initialPosts: {'post_0.txt': 'hello', 'memo.md': MEMO}});

  const openPosts = async (app: ElectronApplication) => {
    await expect.poll(() => shownContents(app)).toEqual(['hello', MEMO].toSorted());
    return {memo: await findPost(app, MEMO), other: await findPost(app, 'hello')};
  };
  const standard = {family: STANDARD_FAMILY, size: 14};

  test('選んだ種類と大きさを、右クリックした付箋の入力欄とプレビューだけに反映し、標準に戻せること', async ({app, post: _post, postsDir}) => {
    const {memo, other} = await openPosts(app);
    const file = path.join(postsDir, 'memo.md');
    const {mtimeMs} = fs.statSync(file);
    const codeFamily = (await fontOf(memo, '.preview p code')).family;
    const blockFamily = (await fontOf(memo, '.preview pre code')).family;

    const fontPage = await openFont(app, memo);
    await expect(fontPage).toHaveTitle('フォント');
    expect(await selectedFont(fontPage)).toEqual(['', '14']);
    expect(await fontPage.locator('html').evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

    // 種類だけを変えても、大きさは変わらない
    const family = await pickFamily(fontPage);
    await expect.poll(() => fontOf(memo, '#editor')).toEqual({family, size: 14});
    expect(await fontOf(memo, '.preview p')).toEqual({family, size: 14});

    // 大きさだけを変えても、種類は変わらない。見出しとコードは、本文との比率のまま変わる
    await fontPage.locator('#font-size').selectOption('20');
    await expect.poll(() => fontOf(memo, '#editor')).toEqual({family, size: 20});
    expect(await fontOf(memo, '.preview p')).toEqual({family, size: 20});
    expect(await fontOf(memo, '.preview h1')).toEqual({family, size: 24});
    expect(await fontOf(memo, '.preview p code')).toEqual({family: codeFamily, size: 18});
    expect(await fontOf(memo, '.preview pre code')).toEqual({family: blockFamily, size: 18});
    expect(codeFamily).not.toBe(family);

    expect(await fontOf(other, '#editor')).toEqual(standard);
    expect(fs.readFileSync(file, 'utf8')).toBe(MEMO);
    expect(fs.statSync(file).mtimeMs).toBe(mtimeMs);

    await fontPage.locator('#font-family').selectOption('');
    await fontPage.locator('#font-size').selectOption('14');
    await expect.poll(() => fontOf(memo, '#editor')).toEqual(standard);
    expect(await fontOf(memo, '.preview p')).toEqual(standard);
  });

  test('別の付箋で開くとその付箋用に開き直し、付箋を閉じるか Cmd+W で閉じること', async ({app, post: _post, postsDir}) => {
    const {memo, other} = await openPosts(app);
    const fontPages = () => app.windows().filter((page) => page.url().endsWith('/font.html'));
    await (await openFont(app, memo)).locator('#font-size').selectOption('24');
    const second = await openFont(app, other);
    await expect.poll(() => fontPages().length).toBe(1);
    expect(await selectedFont(second)).toEqual(['', '14']);

    await focusPost(app, second);
    await clickMenu(app, 'アーカイブ');
    await expect.poll(() => fontPages().length).toBe(0);
    expect(fs.existsSync(path.join(postsDir, 'post_0.txt'))).toBe(true);

    await openFont(app, other);
    await other.locator('.fa-archive').click();
    await expect.poll(() => fontPages().length).toBe(0);
    expect(await windowCount(app)).toBe(1);
  });

  test('保存していない編集を失わないこと', async ({app, post: _post}) => {
    const {other} = await openPosts(app);
    await other.locator('#editor').fill('編集中');
    const fontPage = await openFont(app, other);
    await fontPage.locator('#font-size').selectOption('24');
    await expect.poll(() => fontOf(other, '#editor')).toEqual({...standard, size: 24});
    await expect(other.locator('#editor')).toHaveValue('編集中');
  });

  test.describe('内容が収まらなくなったとき', () => {
    const LINES = Array.from({length: 7}, (_, i) => `${i}`).join('\n');
    test.use({initialPosts: {'post_0.txt': LINES}});

    for (const autoResize of [true, false]) {
      test(`高さの自動調整が${autoResize ? 'オンなら高さを広げる' : 'オフならスクロールできる'}こと`, async ({launch}, testInfo) => {
        writeStatus(testInfo, {posts: {'post_0.txt': {bounds: {x: 100, y: 100, width: 200, height: 200}, autoResize}}});
        const app = await launch();
        const post = await app.firstWindow();
        await expect(post.locator('#editor')).toHaveValue(LINES);
        const layout = async () => ({
          ...await post.locator('#editor').evaluate((el) => ({
            windowHeight: el.ownerDocument.documentElement.clientHeight, overflows: el.scrollHeight > el.clientHeight
          })),
          overflow: await cssValue(post, '#editor', 'overflow-y')
        });
        const before = await layout();
        expect(before.overflows).toBe(false);

        const fontPage = await openFont(app, post);
        await fontPage.locator('#font-size').selectOption('32');
        if (autoResize) {
          await expect.poll(async () => (await layout()).windowHeight).toBeGreaterThan(before.windowHeight);
          await expect.poll(layout).toMatchObject({overflows: false, overflow: 'hidden'});
        } else {
          await expect.poll(layout).toEqual({windowHeight: before.windowHeight, overflows: true, overflow: 'auto'});
        }
        await app.close();
        expect(readStatus(testInfo)?.posts?.['post_0.txt'].autoResize).toBe(autoResize);
      });
    }
  });

  test('一度も動かしていない付箋でも、次回起動時に引き継ぐこと', async ({launch}, testInfo) => {
    let app = await launch();
    const fontPage = await openFont(app, (await openPosts(app)).memo);
    const family = await pickFamily(fontPage);
    await fontPage.locator('#font-size').selectOption('18');
    // 終了を待たずに、すぐ保存する
    await expect.poll(() => readStatus(testInfo)?.posts?.['memo.md'].font).toEqual({family, size: 18});
    await app.close();

    // 動かすとできる幅と高さがない状態にしても、フォントは残る
    const status = readStatus(testInfo);
    writeStatus(testInfo, {...status, posts: {...status?.posts, 'memo.md': {...status?.posts?.['memo.md'], bounds: {}}}});
    app = await launch();
    const {memo, other} = await openPosts(app);
    expect(await fontOf(memo, '#editor')).toEqual({family, size: 18});
    expect(await fontOf(other, '#editor')).toEqual(standard);
    expect(await selectedFont(await openFont(app, memo))).toEqual([family, '18']);
    await app.close();
  });

  test('フォントの項目がない・値がおかしい状態ファイルでも起動し、おかしい項目だけを初期フォントにすること', async ({launch, postsDir}, testInfo) => {
    const state = {bounds: {x: 100, y: 100, width: 200, height: 200}, autoResize: false};
    fs.writeFileSync(path.join(postsDir, 'c.txt'), 'c');
    fs.writeFileSync(path.join(postsDir, 'd.txt'), 'd');
    writeStatus(testInfo, {
      newPostFont: {family: 1, size: 20},
      posts: {
        // フォントの項目がない
        'post_0.txt': state,
        // 種類だけ、大きさだけがおかしい
        'memo.md': {...state, font: {family: ['x'], size: 24}},
        // パソコンにないフォント
        'c.txt': {...state, font: {family: '存在しない "フォント" \\', size: 1000}}
        // d.txt は状態がないので、新規作成時フォントになる
      }
    });
    const app = await launch();
    await expect.poll(() => shownContents(app)).toHaveLength(4);
    expect(await fontOf(await findPost(app, 'hello'), '#editor')).toEqual(standard);
    expect(await fontOf(await findPost(app, MEMO), '#editor')).toEqual({family: STANDARD_FAMILY, size: 24});
    expect(await fontOf(await findPost(app, 'd'), '#editor')).toEqual({family: STANDARD_FAMILY, size: 20});

    // パソコンにない種類は、次の候補の標準で表示する。選んだ名前は残す
    const missing = await findPost(app, 'c');
    expect(await cssValue(missing, '#editor', 'font-family')).toMatch(/^"存在しない .*", "Hiragino Kaku Gothic ProN", Meiryo/);
    expect(await cssValue(missing, '#editor', 'font-size')).toBe('14px');
    const fontPage = await openFont(app, missing);
    await expect(fontPage.locator('#font-family option:checked')).toHaveText('存在しない "フォント" \\（見つかりません）');
    await app.close();
  });
});

test.describe('付箋フォルダの変更', () => {
  test('変更したフォルダが次回起動時に引き継がれること', async ({launch}, testInfo) => {
    const otherDir = testInfo.outputPath('other');
    fs.mkdirSync(otherDir);
    fs.writeFileSync(path.join(otherDir, 'post_0.txt'), 'other');

    const first = await launch();
    await first.firstWindow();
    const settings = await openSettings(first);
    const changed = first.waitForEvent('window');
    await selectFolderInSettings(first, settings, otherDir);
    await expect((await changed).locator('#editor')).toHaveValue('other');
    // 設定の画面の表示も新しいフォルダになる
    await expect(settings.locator('#folder')).toHaveText(otherDir);
    // 終了を待たずに、すぐ保存する
    await expect.poll(() => readStatus(testInfo)?.folder).toBe(otherDir);
    await first.close();

    const second = await launch();
    const window = await second.firstWindow();
    await expect(window.locator('#editor')).toHaveValue('other');
    await second.close();
  });

  test('保存したフォルダがなくなっていたら既定の付箋フォルダを使い、前のフォルダの付箋の状態は使わないこと', async ({launch}, testInfo) => {
    fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
    // 既定の付箋フォルダにある post_0.txt と同じ名前で、なくなったフォルダの状態を入れておく
    fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify({
      folder: testInfo.outputPath('missing'),
      posts: {'post_0.txt': {bounds: {x: 120, y: 140, width: 260, height: 300}, autoResize: false}}
    }));

    const app = await launch();
    const window = await app.firstWindow();
    await expect(window.locator('#editor')).toHaveValue('hello');
    const size = await app.evaluate(({BrowserWindow}) => {
      const [w, h] = BrowserWindow.getAllWindows()[0].getSize();
      return {width: w, height: h};
    });
    expect(size).toEqual({width: 200, height: 200});
    await app.close();
  });
});

// status.json の maxPosts で上限を指定して起動する
const launchWithMax = async (launch: () => Promise<ElectronApplication>, userData: string, maxPosts: number) => {
  fs.mkdirSync(userData, {recursive: true});
  fs.writeFileSync(path.join(userData, 'status.json'), JSON.stringify({maxPosts, posts: {}}));
  return launch();
};

const waitingLabel = (app: ElectronApplication) => app.evaluate(({Menu}) =>
  Menu.getApplicationMenu()?.items[0].submenu?.items
    .find((item) => item.label.startsWith('表示待ち'))?.label ?? null);

// 開いている付箋の内容（並びは問わないので並べ替えて返す）
const shownContents = async (app: ElectronApplication) => {
  const contents = await Promise.all(postPages(app).map((page) => page.locator('#editor').inputValue()));
  return contents.toSorted();
};

// ファイルの更新日時を「今から minutesAgo 分前」にする
const touch = (fullPath: string, minutesAgo: number) => {
  const time = new Date(Date.now() - minutesAgo * 60 * 1000);
  fs.utimesSync(fullPath, time, time);
};

test.describe('表示の上限', () => {
  test.use({initialPosts: {'post_0.txt': 'a', 'post_1.txt': 'b', 'post_2.txt': 'c'}});

  test('更新日時の新しい付箋から開き、上限を超えた分は空きが出たら開くこと', async ({launch, postsDir}, testInfo) => {
    touch(path.join(postsDir, 'post_0.txt'), 30);
    touch(path.join(postsDir, 'post_1.txt'), 10);
    touch(path.join(postsDir, 'post_2.txt'), 20);

    const app = await launchWithMax(launch, testInfo.outputPath('user-data'), 2);
    await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(2);
    await expect.poll(() => shownContents(app)).toEqual(['b', 'c']);
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 1 枚');

    // 起動中に追加したファイルも表示待ちになる
    fs.writeFileSync(path.join(postsDir, 'post_3.txt'), 'd');
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 2 枚');
    expect(await windowCount(app)).toBe(2);

    // 1 枚消すと、表示待ちのうち更新日時が新しい post_3 が開く
    fs.unlinkSync(path.join(postsDir, 'post_1.txt'));
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 1 枚');
    await expect.poll(() => shownContents(app)).toEqual(['c', 'd']);
    await app.close();

    // 上限は次回のために保存される
    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(status.maxPosts).toBe(2);
  });

  test('表示待ちの付箋が起動中に消えたら、その状態は書き込まないこと', async ({launch, postsDir}, testInfo) => {
    touch(path.join(postsDir, 'post_0.txt'), 30);
    touch(path.join(postsDir, 'post_1.txt'), 20);
    touch(path.join(postsDir, 'post_2.txt'), 10);
    const state = {bounds: {x: 120, y: 140, width: 260, height: 300}, autoResize: false};
    fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
    fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'), JSON.stringify({
      folder: postsDir, maxPosts: 1,
      posts: {'post_0.txt': state, 'post_1.txt': state, 'post_2.txt': state}
    }));

    // post_2 が開き、post_0 と post_1 は表示待ちになる
    const app = await launch();
    await app.firstWindow();
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 2 枚');
    fs.unlinkSync(path.join(postsDir, 'post_0.txt'));
    await app.close();

    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(Object.keys(status.posts).toSorted()).toEqual(['post_1.txt', 'post_2.txt']);
  });

  test('上限に達しているときは新しい付箋を作らず、ダイアログで知らせること', async ({launch, postsDir}, testInfo) => {
    const app = await launchWithMax(launch, testInfo.outputPath('user-data'), 2);
    const post = await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(2);
    await app.evaluate(({dialog}) => {
      const messages: string[] = [];
      Reflect.set(globalThis, 'messages', messages);
      // 親ウィンドウなしで呼んでいるので、最初の引数がオプション
      Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
        messages.push(options.message);
        return Promise.resolve({response: 0, checkboxChecked: false});
      }});
    });

    await post.locator('.fa-plus').click();

    await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, 'messages')))
      .toEqual(['表示できる付箋は 2 枚までです。']);
    expect(fs.existsSync(path.join(postsDir, 'post_3.md'))).toBe(false);
    expect(await windowCount(app)).toBe(2);
    await app.close();
  });
});

test.describe('新しい付箋への入力', () => {
  for (const [name, file, create] of [
    ['＋ ボタン', 'post_1.md', (_app, post) => post.locator('.fa-plus').click()],
    ['メニューの「新しい付箋」', 'post_1.md', (app) => clickMenu(app, '新しい付箋')],
    ['メニューの「新しいテキストの付箋」', 'post_1.txt', (app) => clickMenu(app, '新しいテキストの付箋')]
  ] as [string, string, (app: ElectronApplication, post: Page) => Promise<void>][]) {
    test(`${name}で作ると、クリックせずに入力でき、フォーカスを外すと保存されること`, async ({app, post, postsDir}) => {
      // 別の付箋を編集している途中で作る
      await post.locator('#editor').fill('編集の途中');
      const newWindow = app.waitForEvent('window');
      await create(app, post);
      const added = await newWindow;

      const editor = added.locator('#editor');
      await expect(editor).toBeFocused();
      // 新しい付箋がアクティブになっていること
      const window = await app.browserWindow(added);
      const id = await window.evaluate((w) => w.id);
      await expect.poll(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getFocusedWindow()?.id)).toBe(id);

      await added.keyboard.type('# abc');
      await expect(editor).toHaveValue('# abc');
      await expect(editor).toBeFocused();
      await expect(added.locator('.preview')).toHaveCount(0);

      await editor.blur();
      await expect.poll(() => fs.readFileSync(path.join(postsDir, file), 'utf8')).toBe('# abc');
      await expect(added.locator('.preview')).toHaveCount(file.endsWith('.md') ? 1 : 0);

      // 編集の途中だった付箋の内容も保存されること。テストでは OS のフォーカスが移らないので、ここで外す
      await post.locator('#editor').blur();
      await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_0.txt'), 'utf8')).toBe('編集の途中');
    });
  }

  test('先に開いた付箋の準備があとから終わっても、新しい付箋がアクティブのままになること', async ({app, post}) => {
    const newWindow = app.waitForEvent('window');
    await post.locator('.fa-plus').click();
    const added = await newWindow;
    const id = await (await app.browserWindow(added)).evaluate((w) => w.id);
    const focusedId = () => app.evaluate(({BrowserWindow}) => BrowserWindow.getFocusedWindow()?.id);
    await expect.poll(focusedId).toBe(id);

    // 先に開いた付箋の画面から、準備が終わったことがあとから届いた状態にする
    await app.evaluate(({BrowserWindow, ipcMain}, newId) => {
      const first = BrowserWindow.getAllWindows().find((w) => w.id !== newId && !w.webContents.getURL().endsWith('/menu.html'))!;
      ipcMain.emit('post:show', {sender: first.webContents});
    }, id);
    expect(await focusedId()).toBe(id);
  });

  test.describe('アプリで作っていない空の付箋', () => {
    test.use({initialPosts: {'post_0.md': ''}});

    test('起動時に開いたものと、外から追加したものでは、入力欄にフォーカスを当てないこと', async ({app, post, postsDir}) => {
      // 表示するまで待つと、フォーカスを当てる処理も終わっている
      const isVisible = async (page: Page) => (await app.browserWindow(page)).evaluate((w) => w.isVisible());
      await expect.poll(() => isVisible(post)).toBe(true);
      await expect(post.locator('#editor')).not.toBeFocused();

      const newWindow = app.waitForEvent('window');
      fs.writeFileSync(path.join(postsDir, 'memo.md'), '');
      const added = await newWindow;
      await expect.poll(() => isVisible(added)).toBe(true);
      await expect(added.locator('#editor')).not.toBeFocused();
    });
  });
});

test.describe('新しい付箋のファイル名', () => {
  // 以前の版の .txt と今の .md が混ざっていても、どちらかがある番号は使わない
  test.use({initialPosts: {'post_0.txt': 'a', 'post_1.md': 'b', 'post_3.md': 'd'}});

  test('空いている最小の番号を使うこと', async ({app, post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(3);
    await post.locator('.fa-plus').click();

    await expect.poll(() => windowCount(app)).toBe(4);
    expect(fs.existsSync(path.join(postsDir, 'post_2.md'))).toBe(true);
    expect(fs.existsSync(path.join(postsDir, 'post_0.md'))).toBe(false);
  });

  test('メニューの「新しい付箋」は Cmd+N で、Markdown のファイルを作ること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(3);
    expect(await menuAccelerator(app, '新しい付箋')).toBe('CmdOrCtrl+N');
    await clickMenu(app, '新しい付箋');

    await expect.poll(() => windowCount(app)).toBe(4);
    expect(fs.existsSync(path.join(postsDir, 'post_2.md'))).toBe(true);
  });

  test('メニューの「新しいテキストの付箋」は Shift+Cmd+N で、空いている最小の番号の .txt を作ること', async ({app, post: _post, postsDir}) => {
    await expect.poll(() => windowCount(app)).toBe(3);
    expect(await menuAccelerator(app, '新しいテキストの付箋')).toBe('Shift+CmdOrCtrl+N');
    const newWindow = app.waitForEvent('window');
    await clickMenu(app, '新しいテキストの付箋');
    const added = await newWindow;

    await expect.poll(() => windowCount(app)).toBe(4);
    expect(fs.existsSync(path.join(postsDir, 'post_2.txt'))).toBe(true);
    expect(fs.existsSync(path.join(postsDir, 'post_2.md'))).toBe(false);

    // プレーンテキストの付箋なので、# で始めてもプレビューしない。markit 付箋なのでファイル名も出さない
    const editor = added.locator('#editor');
    await editor.fill('# 見出し');
    await editor.blur();
    await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_2.txt'), 'utf8')).toBe('# 見出し');
    await expect(editor).toBeVisible();
    await expect(added.locator('.preview')).toHaveCount(0);
    await expect(added.locator('.file-name')).toHaveText('');
  });
});

test('内容を変えずにフォーカスを外しても、ファイルに書き込まないこと', async ({launch, postsDir}) => {
  const fullPath = path.join(postsDir, 'post_0.txt');
  touch(fullPath, 10);
  const before = fs.statSync(fullPath).mtimeMs;

  const app = await launch();
  const post = await app.firstWindow();
  const editor = post.locator('#editor');
  await expect(editor).toHaveValue('hello');
  await editor.focus();
  await editor.blur();
  await new Promise((resolve) => setTimeout(resolve, 500));

  expect(fs.statSync(fullPath).mtimeMs).toBe(before);
  await app.close();
});

test('上限の既定値は 30 で、状態ファイルに保存されること', async ({launch}, testInfo) => {
  const app = await launch();
  await app.firstWindow();
  await expect.poll(() => windowCount(app)).toBe(1);
  await app.close();

  const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
  expect(status.maxPosts).toBe(30);
});

test('メニューの操作の左にアイコンがあること', async ({app, post}) => {
  test.skip(!isMac, 'アイコンは macOS だけで付けるため');
  // アイコンが付いていない項目。名前を間違えたアイコンは空の画像になるので、それも含める
  const withoutIcon = await app.evaluate(({Menu}) =>
    Menu.getApplicationMenu()?.items.flatMap((menu) => menu.submenu?.items ?? [])
      .filter(({type, icon}) => type !== 'separator' && (!icon || typeof icon === 'string' || icon.isEmpty()))
      .map((item) => item.label));
  expect(withoutIcon).toEqual([]);

  await stubContextMenu(app);
  await post.locator('#editor').click({button: 'right'});
  await expect.poll(() => contextMenuLabels(app)).toContain('カット');
  expect(await app.evaluate(() => {
    const menu = Reflect.get(globalThis, 'contextMenu') as Electron.Menu | undefined;
    return menu?.items
      .filter(({type, icon}) => type !== 'separator' && (!icon || typeof icon === 'string' || icon.isEmpty()))
      .map((item) => item.label);
  })).toEqual([]);
});

test('編集メニューに取り消しとやり直しがあること', async ({app}) => {
  await app.firstWindow();
  const roles = await app.evaluate(({Menu}) =>
    Menu.getApplicationMenu()?.items.find((item) => item.label === '編集')?.submenu?.items
      .map((item) => item.role) ?? []);
  expect(roles).toEqual(expect.arrayContaining(['undo', 'redo']));
});

test('フォーカスを外さずに終了しても、編集した内容が保存されること', async ({launch, postsDir}) => {
  const app = await launch();
  const post = await app.firstWindow();
  const editor = post.locator('#editor');
  await expect(editor).toHaveValue('hello');
  await editor.fill('edited before quit');
  await app.close();

  expect(fs.readFileSync(path.join(postsDir, 'post_0.txt'), 'utf8')).toBe('edited before quit');
});

test('フォーカスを外さずに付箋フォルダを変更しても、編集した内容が保存されること', async ({app, post, postsDir}, testInfo) => {
  const otherDir = testInfo.outputPath('other');
  fs.mkdirSync(otherDir);
  await post.locator('#editor').fill('edited before change');

  await selectFolderInSettings(app, await openSettings(app), otherDir);

  await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_0.txt'), 'utf8'))
    .toBe('edited before change');
});

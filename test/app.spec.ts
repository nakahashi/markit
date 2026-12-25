import fs from 'node:fs';
import path from 'node:path';
import type {ElectronApplication} from '@playwright/test';
import {test, expect} from './fixtures';

const windowCount = (app: ElectronApplication) =>
  app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length);

test('起動して付箋の内容が表示されること', async ({post}) => {
  await expect(post.locator('#editor')).toHaveValue('hello');
});

test.describe('付箋が無いとき', () => {
  test.use({initialPosts: {}});

  test('付箋なしでも起動できること', async ({app}) => {
    await app.evaluate(({app: electronApp}) => electronApp.whenReady());
    expect(await windowCount(app)).toBe(0);
  });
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

test('編集してフォーカスを外すとファイルに保存されること', async ({post, postsDir}) => {
  const editor = post.locator('#editor');
  await editor.fill('edited text');
  await editor.blur();

  await expect.poll(() => fs.readFileSync(path.join(postsDir, 'post_000.txt'), 'utf8'))
    .toBe('edited text');
});

test('ファイルを外から書き換えると画面に反映されること', async ({post, postsDir}) => {
  fs.writeFileSync(path.join(postsDir, 'post_000.txt'), 'external change');

  await expect(post.locator('#editor')).toHaveValue('external change');
});

test('+ボタンで新しい付箋が追加されること', async ({app, post, postsDir}) => {
  const newWindow = app.waitForEvent('window');
  await post.locator('.fa-plus').click();
  await newWindow;

  expect(fs.existsSync(path.join(postsDir, 'post_001.txt'))).toBe(true);
  await expect.poll(() => windowCount(app)).toBe(2);
  // フォルダ監視の 'add' が遅れて届いても二重に開かないこと
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await windowCount(app)).toBe(2);
});

test('×ボタンで付箋がtrashへ移動して閉じること', async ({app, post, postsDir}) => {
  await post.locator('.fa-remove').click();

  await expect.poll(() => windowCount(app)).toBe(0);
  expect(fs.existsSync(path.join(postsDir, 'post_000.txt'))).toBe(false);
  expect(fs.existsSync(path.join(postsDir, 'trash', 'post_000.txt'))).toBe(true);
});

test.describe('状態の保存', () => {
  test.use({initialPosts: {'post_000.txt': 'a', 'post_001.txt': 'b'}});

  test('ウィンドウの位置とサイズが次回起動時に復元され、消えた付箋の状態は捨てられること', async ({launch, postsDir}, testInfo) => {
    const bounds = {x: 120, y: 140, width: 260, height: 300};

    const first = await launch();
    await first.firstWindow();
    await expect.poll(() => windowCount(first)).toBe(2);
    await first.evaluate(({BrowserWindow}, b) => {
      BrowserWindow.getAllWindows().forEach((w) => w.setBounds(b));
    }, bounds);
    await first.close();

    // 終了中に付箋を1枚消しておく
    fs.unlinkSync(path.join(postsDir, 'post_001.txt'));

    const second = await launch();
    await second.firstWindow();
    await expect.poll(() => second.evaluate(({BrowserWindow}) =>
      BrowserWindow.getAllWindows().map((w) => w.getBounds()))).toEqual([bounds]);
    await second.close();

    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(Object.keys(status.posts)).toEqual(['post_000.txt']);
  });
});

test.describe('付箋フォルダの変更', () => {
  test('変更したフォルダが次回起動時に引き継がれ、trash も作られること', async ({launch}, testInfo) => {
    const otherDir = testInfo.outputPath('other');
    fs.mkdirSync(otherDir);
    fs.writeFileSync(path.join(otherDir, 'post_000.txt'), 'other');

    const first = await launch();
    await first.firstWindow();
    // フォルダ選択ダイアログの代わりに otherDir を返し、メニューから付箋フォルダを変更する
    await first.evaluate(({dialog, Menu}, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({canceled: false, filePaths: [dir]});
      Menu.getApplicationMenu()?.items[0].submenu?.items
        .find((item) => item.label === '付箋フォルダ指定...')?.click();
    }, otherDir);
    const changed = await first.waitForEvent('window');
    await expect(changed.locator('#editor')).toHaveValue('other');
    expect(fs.existsSync(path.join(otherDir, 'trash'))).toBe(true);
    await first.close();

    const second = await launch();
    const window = await second.firstWindow();
    await expect(window.locator('#editor')).toHaveValue('other');
    await second.close();
  });

  test('保存したフォルダがなくなっていたら既定の付箋フォルダを使うこと', async ({launch}, testInfo) => {
    fs.mkdirSync(testInfo.outputPath('user-data'), {recursive: true});
    fs.writeFileSync(testInfo.outputPath('user-data', 'status.json'),
      JSON.stringify({folder: testInfo.outputPath('missing'), posts: {}}));

    const app = await launch();
    const window = await app.firstWindow();
    await expect(window.locator('#editor')).toHaveValue('hello');
    await app.close();
  });
});

test.describe('表示の上限', () => {
  test.use({initialPosts: {'post_000.txt': 'a', 'post_001.txt': 'b', 'post_002.txt': 'c'}});

  // status.json の maxPosts で上限を 2 にして起動する
  const launchWithMax = async (launch: () => Promise<ElectronApplication>, userData: string) => {
    fs.mkdirSync(userData, {recursive: true});
    fs.writeFileSync(path.join(userData, 'status.json'), JSON.stringify({maxPosts: 2, posts: {}}));
    return launch();
  };

  const waitingLabel = (app: ElectronApplication) => app.evaluate(({Menu}) =>
    Menu.getApplicationMenu()?.items[0].submenu?.items
      .find((item) => item.label.startsWith('表示待ち'))?.label ?? null);

  test('上限を超えた付箋は表示待ちになり、空きが出たら開くこと', async ({launch, postsDir}, testInfo) => {
    const app = await launchWithMax(launch, testInfo.outputPath('user-data'));
    await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(2);
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 1 枚');

    // 起動中に追加したファイルも表示待ちになる
    fs.writeFileSync(path.join(postsDir, 'post_003.txt'), 'd');
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 2 枚');
    expect(await windowCount(app)).toBe(2);

    // 1 枚消すと、名前順で次の付箋が開く
    fs.unlinkSync(path.join(postsDir, 'post_000.txt'));
    await expect.poll(() => waitingLabel(app)).toBe('表示待ちの付箋: 1 枚');
    await expect.poll(() => windowCount(app)).toBe(2);
    await app.close();

    // 上限は次回のために保存される
    const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
    expect(status.maxPosts).toBe(2);
  });

  test('上限に達しているときは新しい付箋を作らず、ダイアログで知らせること', async ({launch, postsDir}, testInfo) => {
    const app = await launchWithMax(launch, testInfo.outputPath('user-data'));
    const post = await app.firstWindow();
    await expect.poll(() => windowCount(app)).toBe(2);
    await app.evaluate(({dialog}) => {
      const messages: string[] = [];
      Object.assign(globalThis, {messages});
      // 親ウィンドウなしで呼んでいるので、最初の引数がオプション
      Object.assign(dialog, {showMessageBox: (options: Electron.MessageBoxOptions) => {
        messages.push(options.message);
        return Promise.resolve({response: 0, checkboxChecked: false});
      }});
    });

    await post.locator('.fa-plus').click();

    await expect.poll(() => app.evaluate(() =>
      (globalThis as unknown as {messages: string[]}).messages)).toEqual(['表示できる付箋は 2 枚までです。']);
    expect(fs.existsSync(path.join(postsDir, 'post_003.txt'))).toBe(false);
    expect(await windowCount(app)).toBe(2);
    await app.close();
  });
});

test('上限の既定値は 30 で、状態ファイルに保存されること', async ({launch}, testInfo) => {
  const app = await launch();
  await app.firstWindow();
  await expect.poll(() => windowCount(app)).toBe(1);
  await app.close();

  const status = JSON.parse(fs.readFileSync(testInfo.outputPath('user-data', 'status.json'), 'utf8'));
  expect(status.maxPosts).toBe(30);
});

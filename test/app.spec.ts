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

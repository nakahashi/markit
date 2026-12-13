import fs from 'node:fs';
import path from 'node:path';
import {test, expect} from './fixtures.mjs';

const windowCount = (app) =>
  app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length);

test('起動して付箋の内容が表示されること', async ({post}) => {
  await expect(post.locator('#editor')).toHaveValue('hello');
});

test.describe('付箋が無いとき', () => {
  test.use({initialPosts: {}});

  test('付箋なしでも起動できること', async ({app}) => {
    await app.evaluate(({app}) => app.whenReady());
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

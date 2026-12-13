import {test as base, _electron as electron} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 付箋フォルダは out/main から見た ../../posts に固定なので、
// ビルド結果を一時ディレクトリへコピーして本物の posts や status.json に触れずに起動する。
export const test = base.extend({
  // テスト開始時に置いておく付箋ファイル { ファイル名: 内容 }
  initialPosts: [{'post_000.txt': 'hello'}, {option: true}],

  appDir: async ({initialPosts}, use, testInfo) => {
    const dir = testInfo.outputPath('app');
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true});
    for (const name of ['package.json', 'out', 'icons']) {
      fs.cpSync(path.join(root, name), path.join(dir, name), {recursive: true});
    }
    for (const [file, content] of Object.entries(initialPosts)) {
      fs.writeFileSync(path.join(dir, 'posts', file), content);
    }
    await use(dir);
  },

  postsDir: async ({appDir}, use) => {
    await use(path.join(appDir, 'posts'));
  },

  app: async ({appDir}, use, testInfo) => {
    const app = await electron.launch({
      args: [appDir, `--user-data-dir=${testInfo.outputPath('user-data')}`]
    });
    // 失敗したときは trace.zip を残す（npx playwright show-trace で見られる）
    await app.context().tracing.start({screenshots: true, snapshots: true});

    await use(app);

    const failed = testInfo.status !== testInfo.expectedStatus;
    await app.context().tracing.stop(failed ? {path: testInfo.outputPath('trace.zip')} : {});
    await app.close();
  },

  // 最初に開いた付箋の画面
  post: async ({app}, use) => {
    const window = await app.firstWindow();
    await window.locator('#editor').waitFor();
    await use(window);
  }
});

export {expect} from '@playwright/test';

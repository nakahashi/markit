import {test as base, _electron as electron, type ElectronApplication, type Page} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');

// 既定の付箋フォルダは out/main から見た ../../posts なので、
// ビルド結果を一時ディレクトリへコピーして本物の posts や status.json に触れずに起動する。
interface Fixtures {
  initialPosts: Record<string, string | Uint8Array>;
  appDir: string;
  postsDir: string;
  // 本物のゴミ箱の代わりに、付箋のゴミ箱に移したファイルを置くフォルダ
  trashDir: string;
  // 同じ posts / userData でアプリを起動する（再起動のテスト用）
  launch: () => Promise<ElectronApplication>;
  app: ElectronApplication;
  post: Page;
}

export const test = base.extend<Fixtures>({
  // テスト開始時に置いておく付箋ファイル { ファイル名: 内容（文字列は UTF-8 で書く） }
  initialPosts: [{'post_0.txt': 'hello'}, {option: true}],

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

  // 依存する fixture がないので空のパターンにする（Playwright の書き方）
  // oxlint-disable-next-line no-empty-pattern
  trashDir: async ({}, use, testInfo) => {
    const dir = testInfo.outputPath('trash');
    fs.mkdirSync(dir, {recursive: true});
    await use(dir);
  },

  launch: async ({appDir, trashDir}, use, testInfo) => {
    await use(async () => {
      const app = await electron.launch({
        args: [appDir, `--user-data-dir=${testInfo.outputPath('user-data')}`]
      });
      // テストのファイルを本物のゴミ箱に入れないよう、ゴミ箱に移す処理を trashDir への移動に差し替える
      await app.evaluate(({shell}, dir) => {
        const nodeFs = process.getBuiltinModule('node:fs');
        const nodePath = process.getBuiltinModule('node:path');
        Object.assign(shell, {trashItem: (fullPath: string) => {
          nodeFs.renameSync(fullPath, nodePath.join(dir, nodePath.basename(fullPath)));
          return Promise.resolve();
        }});
      }, trashDir);
      // 本物のダイアログで止まらないよう、キャンセルを選んだことにする。中身を確かめるテストは、それぞれで差し替える
      await app.evaluate(({dialog}) => {
        Object.assign(dialog, {showMessageBox: (...args: unknown[]) => {
          const options = args.at(-1) as Electron.MessageBoxOptions;
          return Promise.resolve({response: options.cancelId ?? 0, checkboxChecked: false});
        }});
      });
      return app;
    });
  },

  app: async ({launch}, use, testInfo) => {
    const app = await launch();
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
    // Markdown の付箋はプレビュー中に入力欄を隠すので、表示ではなく要素ができるのを待つ
    await window.locator('#editor').waitFor({state: 'attached'});
    await use(window);
  }
});

export {expect} from '@playwright/test';

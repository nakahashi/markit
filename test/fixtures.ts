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
  // 同じ posts / userData でアプリを起動する（再起動のテスト用）。env は足す環境変数
  launch: (env?: Record<string, string>) => Promise<ElectronApplication>;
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

  launch: async ({appDir}, use, testInfo) => {
    await use(async (env) => {
      const app = await electron.launch({
        env: {...process.env, ...env} as Record<string, string>,
        // 作業中のアプリからフォーカスを奪わないよう、no-focus.cjs をアプリ本体より先に読み込む
        args: ['-r', path.join(__dirname, 'no-focus.cjs'), appDir, `--user-data-dir=${testInfo.outputPath('user-data')}`]
      });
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

# コマンド
- 全チェック: `npm test`（typecheck → lint → build → E2E）
- 型チェック: `npm run typecheck` / lint: `npm run lint`（自動修正は `npm run lint:fix`）
- 1 つのテストだけ: `npx electron-vite build && npx playwright test test/app.spec.ts -g "<テスト名>"`
  - E2E は `out/` のビルド結果を起動するので、先にビルドが必要
- 配布用 dmg の作成: `npm run dist`（`lib/` に出力）。Windows 用の zip は `npm run dist:win`。リリースの流れは `docs/release.md`

# E2E テストの選び方
作業の途中では、変更したファイルに関係するテストだけを `-g` で選んで実行してよい。コミットの前には 1 回、`npm test` で全件を通す。
ただし、ドキュメントや CI など、アプリの挙動が変わらない変更だけのコミットでは、テストを実行しなくてよい。

| 変更した場所 | 実行するテスト |
|---|---|
| `src/main/`, `src/preload/`, `src/shared/`, `post.tsx`, `style.scss`, `index.html`, `test/fixtures.ts`, `test/no-focus.cjs`, 依存やビルドの設定 | 全件 |
| `preview.tsx`, `preview-worker.ts`, `markdown-*.ts` | Markdown、入力と保存、右クリックメニュー、`markdown-edit.spec.ts` |
| `settings.tsx`, `settings.scss`, `settings.html` | 設定、付箋フォルダの変更、完全に削除 |
| `test/*.spec.ts` だけ | 変えたテスト。共通の関数を変えたら、それを使うテストも |
| 配布物の作成・型・lint だけに使う依存の更新だけ | なし（コミットの前も不要。下の条件を満たすこと） |
| ドキュメント、`site/`、CI（`.github/`）だけ | なし（コミットの前も不要） |

- 「配布物の作成・型・lint だけに使う依存」は、`@electron/packager`・`@electron/fuses`・`appdmg`・`@types/*`・`oxlint` 系と、それらだけが使う間接的な依存（例: `minimatch`）
  - マージの条件は、CI（`ci-passed`）の成功と、公開から 7 日たっていること（`docs/security.md`）。日数は CI の `release-age` で確かめる。赤くても、表示された日時を過ぎていればよい。E2E と `npm run dist` は、リリースのときに `release.yml` が回す
  - アプリに入るもの（`react` など）、Electron、ビルド結果やテストを左右するもの（`vite`・`electron-vite`・`sass`・`@playwright/test` など）は含めない。これまでどおり全件
- 複数の行に当てはまるときは、合わせて実行する。表にない場所や、迷うときは全件
- 実行したテスト、省いたテストとその理由を報告する
- `-g` の絞り込みで狙ったテストが選ばれているか、`--list` で確かめる

# 注意点
- `posts/` は実際の付箋データ。`npm start` はここを読み書きするので使わない
  - 手で動作確認するときは `npm run dev`。こちらは `dev-data/`（posts と status.json）を使うので本物には触れない
  - 自動の確認はテストで行う（一時ディレクトリにコピーして起動する）
- E2E は `test/no-focus.cjs` で、前面に出ないようにして起動する。ウィンドウの `show()` / `focus()` / `getFocusedWindow()` は差し替えてあるので、OS の本物のフォーカスの動きは手で確認する
- TypeScript 7 (tsgo) を使っているため typescript-eslint は非対応。lint は oxlint + oxlint-tsgolint
- `package.json` の `overrides`（electron-vite の rolldown を ~1.4.0 に揃える）はビルド失敗を防ぐためのもの。消さない
- `vendor/` は Bootstrap 3 / Font Awesome をそのまま置いたもの。編集しない

# 決め事
- コミットメッセージは `.gitmessage.txt` の書式（先頭に絵文字、件名と本文の間は空行）
- クラスの private なメンバーには `#` を使う（例: `#maxPosts`, `#openWaiting()`）。TypeScript の `private` と `_` は使わない
- モジュール内だけで使う関数・変数は export しないだけにして、`_` は付けない（例: `postManager`, `resolve`）
- 日本語でやりとして
- デスクトップアプリのセッションで PR を作ったら、聞かずに Auto-fix をオンにする

# コマンド
- 全チェック: `npm test`（typecheck → lint → build → E2E）
- 型チェック: `npm run typecheck` / lint: `npm run lint`（自動修正は `npm run lint:fix`）
- 1 つのテストだけ: `npx electron-vite build && npx playwright test test/app.spec.ts -g "<テスト名>"`
  - E2E は `out/` のビルド結果を起動するので、先にビルドが必要
- 配布用 zip の作成: `npm run dist`（`lib/` に出力）。リリースの流れは `docs/release.md`

# 注意点
- `posts/` は実際の付箋データ。`npm start` はここを読み書きするので使わない
  - 手で動作確認するときは `npm run dev`。こちらは `dev-data/`（posts と status.json）を使うので本物には触れない
  - 自動の確認はテストで行う（一時ディレクトリにコピーして起動する）
- TypeScript 7 (tsgo) を使っているため typescript-eslint は非対応。lint は oxlint + oxlint-tsgolint
- `package.json` の `overrides`（electron-vite の rolldown を ~1.4.0 に揃える）はビルド失敗を防ぐためのもの。消さない
- `vendor/` は Bootstrap 3 / Font Awesome をそのまま置いたもの。編集しない

# 決め事
- コミットメッセージは `.gitmessage.txt` の書式（先頭に絵文字、件名と本文の間は空行）
- クラスの private なメンバーには `#` を使う（例: `#maxPosts`, `#openWaiting()`）。TypeScript の `private` と `_` は使わない
- モジュール内だけで使う関数・変数は export しないだけにして、`_` は付けない（例: `postManager`, `resolve`）
- 日本語でやりとして

# Windows 版の課題

Windows 版に残っている課題をまとめたものです。今の振る舞いは [外部仕様](spec.md) を参照してください。

E2E は GitHub Actions の Windows で通ることを確かめています（`e2e-win.yml` を手動で起動する）。Windows の実機ではまだ確認していません。

## 配布までに必要なこと

- **パッケージ作成**: `npm run pac` / `npm run dist` は macOS（arm64）専用。Windows 用のコマンドと配布形式（インストーラー、zip など）を決める。
- **トレイアイコン**: 起動時に `icons/tray.png` を読むが、`npm run pac` の `--ignore` は `out/` と `package.json` 以外を除く。同じ設定で Windows 版を作るとアイコンが入らず、起動に失敗するおそれがある。
- **アプリのアイコン**: macOS 用の `.icns` しかない。Windows 用の `.ico` を作る。
- **リリース**: Windows 版をビルドして GitHub Releases に置く手順がない。
- **動作確認**: Windows の実機で確認する。
  - `![](//サーバー/共有/x.png)` と書いた付箋を開いても、サーバーに接続しないことも確かめる（対策済み。[外部仕様の「画像の読み込み」](spec.md#36-markdown-のプレビュー)）。

# Windows 版の課題

Windows 版に残っている課題をまとめたものです。今の振る舞いは [外部仕様](spec.md) を参照してください。

コードと仕様を読んで洗い出したもので、Windows の実機ではまだ確認していません。

## ショートカットがない操作

macOS ではショートカットで行える操作のうち、Windows では次のものにショートカットがない。

| 操作 | macOS | Windows |
|---|---|---|
| アーカイブ | Cmd+Enter | ヘッダーのボタン、右クリックメニュー |
| ゴミ箱に移す | Cmd+W | ヘッダーのボタン、右クリックメニュー |
| 完全に削除 | Shift+Cmd+D | 右クリックメニュー |
| 新しい付箋 | Cmd+N | ＋、トレイメニュー |
| 新しいテキストの付箋 | Shift+Cmd+N | トレイメニュー |
| 設定 | Cmd+, | トレイメニュー |

## 配布までに必要なこと

- **パッケージ作成**: `npm run pac` / `npm run dist` は macOS（arm64）専用。Windows 用のコマンドと配布形式（インストーラー、zip など）を決める。
- **トレイアイコン**: 起動時に `icons/tray.png` を読むが、`npm run pac` の `--ignore` は `out/` と `package.json` 以外を除く。同じ設定で Windows 版を作るとアイコンが入らず、起動に失敗するおそれがある。
- **アプリのアイコン**: macOS 用の `.icns` しかない。Windows 用の `.ico` を作る。
- **リリース**: Windows 版をビルドして GitHub Releases に置く手順がない。
- **動作確認**: Windows の実機での確認と、Windows での自動テストの方法を決める。

## 文書の食い違い

- README は「Windows、Macで動作します」と書いているが、Windows 版は配布していない（紹介ページでは「準備中」）。

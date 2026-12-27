# markit（マーキ）

markit はデスクトップに付箋を張り付けられるアプリケーションです。

各付箋の内容は、常にローカルの1つのテキストファイルと同期します。なので、

 * 好きなエディタやスクリプトから、付箋の内容を編集できます。
 * 付箋の内容を簡単に他の目的に流用できます。
 * クラウドストレージサービスを使えば、複数クライアントでの付箋の同期も簡単です。

付箋をMarkdownフォーマットで作成すると、編集はプレーンテキスト、編集時以外はMarkdownプレビューで表示できます。

markitはWindows、Macで動作します。

目下開発中です…

## インストール（macOS / Apple Silicon）

macOS 13（Ventura）以降が必要です。

1. [Releases](https://github.com/nakahashi/markit/releases) から `markit-mac-arm64.dmg` をダウンロードして開き、`markit` を「アプリケーション」フォルダへドラッグします。
2. 初回は開こうとするとブロックされます（Apple の署名をしていないため）。「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押すと起動できます。手順は dmg を開いたウィンドウにも書いてあります。

付箋は `~/Documents/markit` に保存されます。

ファイルの扱いや操作の詳しい仕様は [外部仕様](docs/spec.md) を参照してください。

リリースの手順は [リリース手順](docs/release.md) を参照してください。

## コミットメッセージルール

```
$ git config --local commit.template .gitmessage.txt
```

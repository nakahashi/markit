# markit（マーキ）

markit は、デスクトップに付箋を貼れる macOS 用のアプリケーションです。

付箋 1 枚が 1 つのテキストファイルに対応し、内容は互いに反映されます。なので、

- 好きなエディタやスクリプトから、付箋の内容を編集できます。
- 付箋の内容を簡単に他の目的に流用できます。
- 付箋を置くフォルダを自由に選べます。クラウドストレージのフォルダや、Obsidian の Vault の中のフォルダも使えます。

画面の様子は [紹介ページ](https://nakahashi.github.io/markit/) で見られます。

## 主な機能

- **Markdown**: 編集はプレーンテキスト、編集していないあいだはプレビューで表示します。チェックリストは、プレビューのままクリックで付け外しできます。
- **画像**: スクリーンショットの貼り付けや、画像ファイルのドラッグ＆ドロップで付箋に入れられます。画像は付箋フォルダの `images` フォルダに保存します。付箋から画像の行を消しても、画像のファイルは残ります。見られたくない画像は `images` フォルダからも消してください。
- **コードの色付け**: コードブロックに言語名を書くと、その言語に合わせて色を付けます。
- **入力補助**: リストやコードブロックの続きを自動で補います。
- **アーカイブ**: 使い終わった付箋は `archive` フォルダに移して、後から見返せます。残したくない付箋は、完全に削除することもできます。

新しい付箋は Markdown（`.md`）で作ります。メニューの「新しいテキストの付箋」を選ぶと、プレーンテキスト（`.txt`）になります。

操作やファイルの扱いの詳しい仕様は [外部仕様](docs/spec.md) を参照してください。

## インストール（macOS / Apple Silicon）

macOS 13（Ventura）以降が必要です。Intel Mac 版と Windows 版は配布していません（[Windows 版の課題](docs/windows.md)）。

1. [Releases](https://github.com/nakahashi/markit/releases) から `markit-mac-arm64.dmg` をダウンロードして開き、`markit` を「アプリケーション」フォルダへドラッグします。
2. 初回は開こうとするとブロックされます（Apple の署名をしていないため）。「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押すと起動できます。手順は dmg を開いたウィンドウにも書いてあります。

付箋は `~/Documents/markit` に保存されます。場所は設定の画面で変えられます。

自動更新はありません。新しい版は [Releases](https://github.com/nakahashi/markit/releases) から入れ直してください。

## 開発

Node.js の版は [mise.toml](mise.toml) に書いてあります。

```sh
npm install
npm run dev     # 開発用の付箋（dev-data/）で起動する
npm test        # 型チェック・lint・ビルド・E2E テスト
npm run dist    # 配布用の dmg を lib/ に作る（macOS のみ）
```

コミットメッセージは [.gitmessage.txt](.gitmessage.txt) の書式で書きます。`npm install` のときに、git のテンプレートとして設定されます。

- [セキュリティ](docs/security.md): 気をつけることと、今の対処
- [リリース手順](docs/release.md)

脆弱性を見つけたときは、公開の Issue には書かず、[SECURITY.md](SECURITY.md) の方法で知らせてください。

## ライセンス

[ISC](LICENSE)

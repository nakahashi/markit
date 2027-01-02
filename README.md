# markit（マーキ）

[![pr-check](https://github.com/nakahashi/markit/actions/workflows/pr-check.yml/badge.svg?branch=main&event=push)](https://github.com/nakahashi/markit/actions/workflows/pr-check.yml?query=branch%3Amain+event%3Apush)

markit は、デスクトップに付箋を貼れる macOS・Windows 用のアプリケーションです。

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

操作やファイルの扱いの詳しい仕様は [外部仕様](docs/spec.md) を参照してください。まだ片付いていないことは [残っている課題](docs/known-issues.md) にまとめています。

## インストール（macOS / Apple Silicon）

macOS 13（Ventura）以降が必要です。Intel Mac 版は配布していません。

1. [Releases](https://github.com/nakahashi/markit/releases) から `markit-mac-arm64.dmg` をダウンロードして開き、`markit` を「アプリケーション」フォルダへドラッグします。
2. 初回は開こうとするとブロックされます（Apple の署名をしていないため）。「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押すと起動できます。手順は dmg を開いたウィンドウにも書いてあります。

付箋は `~/Documents/markit` に保存されます。場所は設定の画面で変えられます。

更新するには、「markit」メニューの「更新を確認...」を選びます。新しい版があれば、「更新」を押すとダウンロードして入れ替え、再起動します。更新の後に、書類フォルダなどへのアクセスの許可を macOS がもう一度聞くことがあります。

0.2.1 以前にはこのメニューがないので、[Releases](https://github.com/nakahashi/markit/releases) から入れ直してください。

## インストール（Windows / x64）

Windows 10 以降が必要です。ARM 版は配布していません。

1. [Releases](https://github.com/nakahashi/markit/releases) から `markit-win-x64.zip` をダウンロードして展開し、`markit-win32-x64` フォルダを好きな場所に置きます。
2. フォルダの中の `markit.exe` を起動します。「Windows によって PC が保護されました」と出たら（署名をしていないため）、「詳細情報」の「実行」を押します。

付箋は「ドキュメント」の `markit` フォルダに保存されます。場所は設定の画面で変えられます。設定や終了は、タスクトレイのアイコンの右クリックメニューから選びます。

更新するには、タスクトレイのアイコンの右クリックメニューの「更新を確認...」を選びます。新しい版があれば、「更新」を押すとダウンロードし、markit をいったん終了して、入れ替えてから自動で起動します。付箋と設定はそのまま残ります。markit のフォルダにほかのファイルを置いていると、自動では更新できません。

0.4.0 以前の Windows 版にはこのメニューがないので、markit を終了してから、新しい zip の中のフォルダに置き換えてください。

## 開発

開発の手順は macOS（Apple Silicon）向けです。Node.js の版は [mise.toml](mise.toml) に書いてあり、mise で揃えます。

1. mise を入れる（[mise 公式のインストール手順](https://mise.jdx.dev/getting-started.html)）
2. リポジトリを clone して、そのディレクトリに入る

   ```sh
   git clone https://github.com/nakahashi/markit.git
   cd markit
   ```

3. mise.toml に書いてある版の Node.js を入れる

   ```sh
   mise install
   ```

4. 依存を入れる

   ```sh
   npm install
   ```

5. 開発用の付箋で起動する

   ```sh
   npm run dev
   ```

`npm run dev` は開発用の付箋（`dev-data/`、初回に自動で作られる）を使い、`posts/` には触れません。

そのほかのコマンドです。

```sh
npm test          # 型チェック・lint・ビルド・E2E テスト
npm run dist      # 配布用の dmg を lib/ に作る（macOS のみ）
npm run dist:win  # Windows 用の zip を lib/ に作る
```

コミットメッセージは [.gitmessage.txt](.gitmessage.txt) の書式で書きます。`npm install` のときに、git のテンプレートとして設定されます。

- [内部仕様](docs/internals.md): アーキテクチャー、技術スタック、実現のうえで特筆すべきこと
- [開発の流れ](docs/factory.md): Issue から公開までの進め方と、ソフトウェアファクトリーの用語
- [セキュリティ](docs/security.md): 気をつけることと、今の対処
- [リリース手順](docs/release.md)

脆弱性を見つけたときは、公開の Issue には書かず、[SECURITY.md](SECURITY.md) の方法で知らせてください。

## ライセンス

[ISC](LICENSE)

# リリース手順

macOS（Apple Silicon）版を GitHub Releases に置く手順です。Windows 版はまだ配布していません。

`v*` のタグを push すると、GitHub Actions（[.github/workflows/release.yml](../.github/workflows/release.yml)）が次を行います。1〜3 は読み取りだけの権限の `build` ジョブ、4 は書き込みの権限を持つ `release` ジョブです。

1. タグと `package.json` の `version` が一致し、リリースノートのファイルがあるか確かめる（違えば止まる）
2. `npm test`（型チェック・lint・ビルド・E2E）
3. `npm run dist` で `markit-mac-arm64.dmg` を作る
4. タグ名でリリースを作り、dmg を添付する。リリースノートは `docs/releases/<タグ名>.md` の内容に、前のタグからの変更へのリンクを自動で足したものになる

## 手順

### 1. 手元で確認する

main が最新で、作業中の変更がない状態にします。

```sh
git switch main
git pull
git status            # 何も出ないこと
npm test
```

パッケージ化したアプリも一度起動して確かめます。

```sh
npm run dist
open lib/bin/markit-darwin-arm64/markit.app
open lib/markit-mac-arm64.dmg   # 背景の説明とアイコンの位置を見る
npx electron-fuses read --app lib/bin/markit-darwin-arm64/markit.app   # Fuses の状態を見る
```

- Fuses は、`RunAsNode`・`EnableNodeOptionsEnvironmentVariable`・`EnableNodeCliInspectArguments` が Disabled、`EnableEmbeddedAsarIntegrityValidation`・`OnlyLoadAppFromAsar` が Enabled になっていることを確かめます（理由は [セキュリティ](security.md#配布)）。
- 配布版の付箋フォルダは `~/Documents/markit`、状態ファイルは `~/Library/Application Support/markit/status.json` です。
  手元の `npm start` と同じ状態ファイルを使うので、前回 `npm start` で使ったフォルダが開くことがあります。

### 2. リリースノートを書く

次のバージョンの番号で `docs/releases/v0.1.4.md` のようなファイルを作り、コミットします。前の版のファイルを写して直すと楽です。

- ダウンロードする人に向けて、何が変わったか、更新のしかた、動作環境を書きます。
- 前のタグからの変更へのリンク（Full Changelog）は自動で付くので書きません。

### 3. リリースする

```sh
npm version patch
```

`npm version` の後ろには、上げ方かバージョン番号を書きます。今が 0.1.1 なら次のようになります。

| コマンド | 結果 | 使う場面の目安 |
|---|---|---|
| `npm version patch` | 0.1.1 → 0.1.2 | 不具合の修正や小さな改善 |
| `npm version minor` | 0.1.1 → 0.2.0 | 機能の追加 |
| `npm version major` | 0.1.1 → 1.0.0 | 大きな区切り、互換性のない変更 |
| `npm version 0.5.0` | 0.1.1 → 0.5.0 | 番号を自分で決めたいとき |

実行すると、次のことが順に行われます（`package.json` の `preversion` / `version` / `postversion`）。

1. 未コミットの変更がないこと、main にいること、origin/main に遅れていないこと、リリースノートがコミットされていることを確かめる（違えば止まる）
2. `npm test`（失敗すれば止まる）
3. `package.json`・`package-lock.json`・`docs/spec.md` のバージョンを書き換える
4. コミット（`🆙 v0.1.2`。書式は `.npmrc` の `message`）とタグを作る
5. main とタグを push する

タグが push されるとワークフローが動き、成功するとリリースが**公開**されます（下書きにはなりません）。
途中に確認は入らないので、手順 1 と 2 を済ませてから実行してください。

- push だけ失敗したときは、コミットとタグはできています。原因を直して `git push --atomic origin main v0.1.2` を実行します。

### 4. 結果を確かめる

```sh
gh run watch                 # ワークフローの進み具合を見る
gh release view v0.2.0       # リリースと添付ファイルを確かめる
```

- 公開した後にリリースノートを直すときは、GitHub の画面か `gh release edit` を使い、`docs/releases/` のファイルも合わせます。

## 失敗したとき

### ワークフローが失敗した（リリースはできていない）

`build` が成功していて `release` だけが失敗し、コードを直す必要がないときは、7 日以内なら `gh run rerun <実行の ID> --failed` で `release` だけをやり直せます。

それ以外は、原因を直してから、タグを付け直します。

```sh
gh run view --log-failed     # 失敗したログを見る
# 直してコミット・push したら
git tag -d v0.2.0
git push origin :refs/tags/v0.2.0
git tag v0.2.0
git push origin v0.2.0
```

### 公開したリリースを取り下げたい

```sh
gh release delete v0.2.0 --cleanup-tag   # リリースとタグを消す
git tag -d v0.2.0
```

すでにダウンロードした人がいるかもしれないので、同じバージョン番号で中身の違うものを出し直すより、バージョンを上げて出し直すほうが安全です。

## GitHub Actions を更新する

ワークフローで使う action は、バージョンをハッシュで固定し、コメントに版を書いています（例: `actions/checkout@3d3c42e… # v7.0.1`）。
書き換えには [pinact](https://github.com/suzuki-shunsuke/pinact) を使います（入っていなければ `brew install pinact`）。

```sh
export GITHUB_TOKEN=$(gh auth token)   # GitHub API の回数制限を避ける
pinact run -u --min-age 7              # 最新の版に上げて、ハッシュで固定する
pinact run --check --verify            # ハッシュとコメントの版が合っているか確かめる
git diff .github/workflows
```

- `--min-age 7` は、公開から 7 日たっていない版を避ける指定です。
- メジャーバージョンも上がるので、上がったものはリリースノートで互換性のない変更を確かめます。
- 新しい action を足すときは `@v4` のように書いてから `pinact run` を実行すると、版を上げずにハッシュに置き換わります。
- `pages.yml` は変更を main に push すると動きます。`release.yml` が動くのは次のリリースのときなので、そのときは `gh run watch` で最後まで見ます。

## 補足

- **紹介ページの Download リンク**は `releases/latest/download/markit-mac-arm64.dmg` で、常に最新のリリースを指します。
  リリースのたびに直す必要はありませんが、dmg の名前を変えるとリンクが切れます。
- **アプリの「更新を確認...」**も最新のリリースを見ます。公開しても、使っている人に自動では知らせません。
  dmg の名前、アプリの名前（`markit.app`）、バンドル ID、タグの形（`v0.1.2`）を変えると、前の版のメニューから更新できなくなります。
- **dmg を手元で作るだけ**なら `npm run dist`。`lib/` に出力します（git の管理対象外）。
- **dmg の見た目**は `dmg/` にあります。アイコンの位置とウィンドウの大きさは `appdmg.json`、背景の説明文は `background.html` です。
  `background.html` を直したら `npm run dmg:background` で PNG を作り直し、PNG もコミットします。
- **アイコン**の元の絵は `icons/note.svg` です。直したら `npm run icons` でアプリ・Windows のトレイ・紹介ページ用の画像を作り直し、画像もコミットします。
- **バンドルに入るもの**は `out/` と `package.json` だけです（`npm run pac` の `--ignore` で絞っています）。
  `posts/` などの実データが入らないようにするためなので、この指定は外さないでください。
  中身は `npx @electron/asar list lib/bin/markit-darwin-arm64/markit.app/Contents/Resources/app.asar` で確かめられます。
- **署名**: Apple の Developer ID による署名・公証はしておらず、アドホック署名だけです。
  利用者は初回起動時に「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押す必要があります（README と dmg の背景に記載）。
- **Intel Mac 版・Windows 版**は作っていません。対応 OS の扱いは [外部仕様](spec.md) の 5 章を参照してください。

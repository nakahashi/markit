# リリース手順

macOS（Apple Silicon）版を GitHub Releases に置く手順です。Windows 版はまだ配布していません。

`v*` のタグを push すると、GitHub Actions（[.github/workflows/release.yml](../.github/workflows/release.yml)）が次を行います。

1. タグと `package.json` の `version` が一致するか確かめる（違えば止まる）
2. `npm test`（型チェック・lint・ビルド・E2E）
3. `npm run dist` で `markit-<version>-mac-arm64.zip` を作る
4. タグ名でリリースを作り、zip を添付する。リリースノートは前のタグからの変更から自動で作る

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
```

- 配布版の付箋フォルダは `~/Documents/markit`、状態ファイルは `~/Library/Application Support/markit/status.json` です。
  手元の `npm start` と同じ状態ファイルを使うので、前回 `npm start` で使ったフォルダが開くことがあります。

### 2. バージョンを上げる

```sh
npm version 0.2.0 --no-git-tag-version   # package.json と package-lock.json を書き換える
git commit -am "🆙 v0.2.0"
```

- `--no-git-tag-version` を付けるのは、コミットメッセージを `.gitmessage.txt` の書式にするためです（タグは次の手順で作ります）。

### 3. push してタグを付ける

```sh
git push origin main
git tag v0.2.0
git push origin v0.2.0
```

タグを push した時点でワークフローが動き、成功するとリリースが**公開**されます（下書きにはなりません）。

### 4. 結果を確かめる

```sh
gh run watch                 # ワークフローの進み具合を見る
gh release view v0.2.0       # リリースと添付ファイルを確かめる
```

- 必要ならリリースノートを GitHub の画面か `gh release edit v0.2.0 --notes-file <ファイル>` で書き直します。

## 失敗したとき

### ワークフローが失敗した（リリースはできていない）

原因を直してから、タグを付け直します。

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

## 補足

- **zip を手元で作るだけ**なら `npm run dist`。`lib/` に出力します（git の管理対象外）。
- **バンドルに入るもの**は `out/` と `package.json` だけです（`npm run pac` の `--ignore` で絞っています）。
  `posts/` などの実データが入らないようにするためなので、この指定は外さないでください。
  中身は `npx @electron/asar list lib/bin/markit-darwin-arm64/markit.app/Contents/Resources/app.asar` で確かめられます。
- **署名**: Apple の Developer ID による署名・公証はしておらず、アドホック署名だけです。
  利用者は初回起動時に「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押す必要があります（README に記載）。
- **Intel Mac 版・Windows 版**は作っていません。対応 OS の扱いは [外部仕様](spec.md) の 5 章を参照してください。

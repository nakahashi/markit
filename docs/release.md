# リリース手順

macOS（Apple Silicon）版と Windows（x64）版を GitHub Releases に置く手順です。

GitHub の画面だけで進められます。使うワークフローは 2 つで、どちらも Actions の画面の Run workflow で起動します。起動できるのはオーナーだけです。

- [release-prepare](https://github.com/nakahashi/markit/actions/workflows/release-prepare.yml): バージョンを上げ、Claude がリリースノートを書く。書き終わると、スクリプトがコミットして PR を作る
- [release](https://github.com/nakahashi/markit/actions/workflows/release.yml): main をテスト・ビルドして公開する

main は CI（`ci-passed`）を通った変更だけを受け付けるので、バージョンを上げる変更も PR で入れます。

## 手順

### 1. 準備する

[release-prepare](https://github.com/nakahashi/markit/actions/workflows/release-prepare.yml) の Run workflow を押し、上げ方を選びます。今が 0.1.1 なら次のようになります。

| 上げ方 | 結果 | 使う場面の目安 |
|---|---|---|
| `patch` | 0.1.1 → 0.1.2 | 不具合の修正や小さな改善 |
| `minor` | 0.1.1 → 0.2.0 | 機能の追加 |
| `major` | 0.1.1 → 1.0.0 | 大きな区切り、互換性のない変更 |

数分で `🆙 v0.1.2` という PR ができます（実行結果の画面にもリンクが出ます）。中身は次の 2 つです。

- `package.json`・`package-lock.json`・`docs/spec.md` のバージョンの書き換え
- 前の版から後にマージした PR をもとに Claude が書いた、リリースノート `docs/releases/v0.1.2.md`

### 2. リリースノートを確かめて、PR をマージする

1. PR の Files changed でノートを読みます。直すところがあれば、PR の本文の「ここで編集」から直して、同じブランチにコミットします。
   - 利用者に関係のない変更（CI、ドキュメントなど）はノートに載せず、PR の本文に並べます。載せたいものがないかを見ます。
   - 前のタグからの変更へのリンク（Full Changelog）は公開のときに自動で付くので、ノートには書きません。
2. CI が通ったらマージします。

ノートの書き方は [.claude/skills/write-release-notes/SKILL.md](../.claude/skills/write-release-notes/SKILL.md) で決めています。毎回同じところを直すようなら、ここを直します。

### 3. 公開する

[release](https://github.com/nakahashi/markit/actions/workflows/release.yml) の Run workflow を、ブランチは main のまま押します。次のことが順に行われ、成功するとリリースが**公開**されます（下書きにはならず、途中の確認もありません）。

1. `check`: main で起動したこと、そのバージョンのタグがまだないこと、リリースノートがあることを確かめる
2. `build-mac`: macOS で `npm test`（型チェック・lint・ビルド・E2E 全件）を回し、`npm run dist` で `markit-mac-arm64.dmg` を作る。読み取りだけの権限で動く
   - 同時に `build-win` で、Windows の E2E 全件を回し、`markit-win-x64.zip` を作って起動することを確かめる（[e2e-win.yml](../.github/workflows/e2e-win.yml)）
3. `release`: 起動したときの main のコミットにタグを作り、dmg と zip を添付したリリースを公開する。書き込みの権限を持つのはこのジョブだけ

どこかで失敗すると、その先には進みません。E2E が失敗したときは、タグもリリースもできません。

公開したら [Releases](https://github.com/nakahashi/markit/releases) で、ノートと dmg、zip があることを確かめます。
公開した後にリリースノートを直すときは、GitHub の画面で直し、`docs/releases/` のファイルも合わせます。

### 手元の Mac で確かめたいとき

必須ではありません。Electron や dmg、Fuses の設定を変えたときなど、E2E では分からないことを確かめるときに、公開の前に行います。

```sh
git switch main
git pull
npm run dist
open lib/bin/markit-darwin-arm64/markit.app
open lib/markit-mac-arm64.dmg   # 背景の説明とアイコンの位置を見る
npx electron-fuses read --app lib/bin/markit-darwin-arm64/markit.app   # Fuses の状態を見る
```

- Fuses は、`RunAsNode`・`EnableNodeOptionsEnvironmentVariable`・`EnableNodeCliInspectArguments` が Disabled、`EnableEmbeddedAsarIntegrityValidation`・`OnlyLoadAppFromAsar` が Enabled になっていることを確かめます（理由は [セキュリティ](security.md#配布)）。
- 配布版の付箋フォルダは `~/Documents/markit`、状態ファイルは `~/Library/Application Support/markit/status.json` です。
  手元の `npm start` と同じ状態ファイルを使うので、前回 `npm start` で使ったフォルダが開くことがあります。

## 失敗したとき

### 公開する前に失敗した

タグはできていないので、バージョンは上げ直しません。

- **コードを直す必要があるとき**: PR で直して main に入れ、release をもう一度起動します。
- **一時的な失敗のとき**: 失敗した実行の画面で Re-run failed jobs を押します。dmg と zip は 7 日残るので、`release` だけの失敗ならビルドからやり直さずに済みます。
- **`release` が権限のエラー（403）で失敗したとき**: 実行中に main が進み、起動したときのコミットがワークフローを変えるものだと、GitHub がタグを作らせません。release をもう一度起動します。

### 準備をやり直したい

もう PR ができていて中身に問題がなければ、やり直さずにその PR をマージします。同じ版の準備をもう一度起動すると、ブランチが残っているので失敗します。

やり直すときは、PR を閉じ、`release/v*` のブランチを GitHub の画面で消してから、release-prepare をもう一度起動します。
準備の途中で失敗したときも、ブランチが残っていれば消します。

### 公開したリリースを取り下げたい

GitHub の画面でリリースを消し、続けてタグも消します。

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
- `pages.yml` は変更を main に push すると動きます。`release-prepare.yml` と `release.yml` が動くのは次のリリースのときなので、そのときは実行の画面で最後まで見ます。

## 補足

- **紹介ページの Download リンク**は `releases/latest/download/markit-mac-arm64.dmg` で、常に最新のリリースを指します。
  Windows 版は `releases/latest/download/markit-win-x64.zip` です。
  リリースのたびに直す必要はありませんが、dmg や zip の名前を変えるとリンクが切れます。
- **アプリの「更新を確認...」**も最新のリリースを見ます。公開しても、使っている人に自動では知らせません。
  dmg の名前、アプリの名前（`markit.app`）、バンドル ID、タグの形（`v0.1.2`）を変えると、前の版のメニューから更新できなくなります。
  Windows では、zip の名前（`markit-win-x64.zip`）、zip の中のフォルダの名前（`markit-win32-x64`）、`markit.exe` の名前、その製品名（`markit`）とバージョン（`package.json` の `version` と同じ）、タグの形がこれに当たります。
  zip の中の `resources/markit-files.txt`（`npm run pac:win` の最後に [win/write-file-list.mjs](../win/write-file-list.mjs) が作る、ファイルの一覧）がなかったり、実際の中身と違ったりすると、その版から先に更新できなくなります。一覧を作った後に、ファイルを足さないでください。
- **dmg を手元で作るだけ**なら `npm run dist`。`lib/` に出力します（git の管理対象外）。
- **dmg の見た目**は `dmg/` にあります。アイコンの位置とウィンドウの大きさは `appdmg.json`、背景の説明文は `background.html` です。
  `background.html` を直したら `npm run dmg:background` で PNG を作り直し、PNG もコミットします。
- **アイコン**の元の絵は `icons/note.svg` です。直したら `npm run icons` でアプリ・Windows のトレイ・紹介ページ用の画像を作り直し、画像もコミットします。
- **バンドルに入るもの**は `out/` と `package.json`、Windows 版ではトレイのアイコンだけです（`npm run pac` と `npm run pac:win` の `--ignore` で絞っています）。
  `posts/` などの実データが入らないようにするためなので、この指定は外さないでください。
  中身は `npx @electron/asar list lib/bin/markit-darwin-arm64/markit.app/Contents/Resources/app.asar` で確かめられます。
- **署名**: Apple の Developer ID による署名・公証はしておらず、アドホック署名だけです。
  利用者は初回起動時に「システム設定 > プライバシーとセキュリティ」の「このまま開く」を押す必要があります（README と dmg の背景に記載）。
  Windows 版も署名していないので、SmartScreen の警告が出ることがあります。
- **Intel Mac 版・Windows の ARM 版**は作っていません。対応 OS の扱いは [外部仕様](spec.md) の 5 章を参照してください。

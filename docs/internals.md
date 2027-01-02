# markit 内部仕様

この文書は、markit の内部の作り（アーキテクチャー、技術スタック、実現のうえで特筆すべきこと）をまとめたものです。

- 外から見た振る舞いは [外部仕様](spec.md)、守るべき対処とその理由は [セキュリティ](security.md) を参照してください。ここでは繰り返しません。
- 細かい理由はコードのコメントに書いてあります。この文書は、コードを読む前に全体をつかむためのものです。

## 1. アーキテクチャー

### 1.1 全体

Electron のアプリで、付箋 1 枚が 1 つの `BrowserWindow` です。ファイル・ウィンドウ・設定はすべてメインプロセスが持ち、画面は表示と入力だけを受け持ちます。

```mermaid
flowchart LR
  subgraph main["メインプロセス（src/main）"]
    index["index.ts<br>起動・メニュー・フォルダ監視"]
    pm["PostManager<br>付箋の一覧と状態"]
    updater["Updater<br>アプリの更新"]
  end
  subgraph renderer["画面（src/renderer）"]
    post["付箋 × N"]
    settings["設定"]
    font["フォント"]
    menu["メニュー（Windows）"]
  end
  files[("付箋フォルダ")]
  status[("status.json")]
  github["GitHub Releases"]

  index --> pm
  index --> updater
  pm <--> files
  index <--> status
  updater --> github
  post <-- "preload / IPC" --> pm
  settings <-- "preload / IPC" --> index
  font <-- "preload / IPC" --> index
  menu -- "preload / IPC" --> index
```

### 1.2 ディレクトリ

| 場所 | 役割 |
|---|---|
| `src/main/` | メインプロセス。Node.js と Electron の API を使う |
| `src/preload/` | 画面に公開する API。画面の種類ごとに 1 ファイル |
| `src/renderer/` | 画面。HTML・TypeScript（React）・SCSS |
| `src/shared/` | 3 つで共有する型と値（状態ファイルの形、色、フォントなど） |
| `vendor/` | Bootstrap 3 と Font Awesome の配布物（編集しない） |
| `test/` | Playwright のテスト |
| `icons/`、`dmg/`、`win/` | アイコン、dmg の見た目、Windows の配布物に入れるファイル一覧を作るスクリプト |

### 1.3 メインプロセスのモジュール

| ファイル | 役割 |
|---|---|
| [index.ts](../src/main/index.ts) | 起点。状態ファイルの読み書き、メニューとトレイ、付箋フォルダの監視、権限の制限。ほかのモジュールをつなぐ |
| [post-manager.ts](../src/main/post-manager.ts) | 付箋の中心。ファイルの判定、開く・保存・アーカイブ・削除、表示待ち、付箋の IPC |
| [image-store.ts](../src/main/image-store.ts) | 取り込み画像の保存と、使われていない画像の調査・削除 |
| [post-image.ts](../src/main/post-image.ts) | プレビューの画像を返す `post-image:` プロトコル |
| [inside.ts](../src/main/inside.ts) | パスが付箋フォルダの中にあるかの判定 |
| [header-hover.ts](../src/main/header-hover.ts) | ヘッダーにマウスが乗っているかの検知 |
| [settings-window.ts](../src/main/settings-window.ts)、[font-window.ts](../src/main/font-window.ts)、[menu-window.ts](../src/main/menu-window.ts) | 付箋以外のウィンドウと、その IPC |
| [updater.ts](../src/main/updater.ts) | 更新の進行とダイアログ |
| [update.ts](../src/main/update.ts)、[update-win.ts](../src/main/update-win.ts) | 更新の確認・ダウンロードと、macOS / Windows それぞれの入れ替え。Electron に依存しない |
| [task.ts](../src/main/task.ts) | Windows のジャンプリストの項目と、起動時の引数の解釈 |
| [dev-server.ts](../src/main/dev-server.ts)、[guide.ts](../src/main/guide.ts)、[format-date.ts](../src/main/format-date.ts) | 開発サーバーの URL、使い方の付箋の内容、ファイル名に使う日時 |

`PostManager` はメニューや状態ファイルを直接は触らず、`onSettingsChange` や `onWaitingChange` などのコールバックで変化を知らせます。受けた `index.ts` が、メニューの作り直しや状態ファイルの書き込みをします。

### 1.4 画面とのやり取り

画面は 4 種類あり、それぞれが専用の HTML・preload・公開 API を持ちます。

| 画面 | HTML / 起点 | 公開する API | IPC の接頭辞 |
|---|---|---|---|
| 付箋 | `index.html` / `post.tsx` | `window.markit` | `post:`（ほかに `add-post`、`archive-post`） |
| 設定 | `settings.html` / `settings.tsx` | `window.markitSettings` | `settings:` |
| フォント | `font.html` / `font.tsx` | `window.markitFont` | `font:` |
| メニュー（Windows で付箋がないとき） | `menu.html` / `menu.ts`（React は使わない） | `window.markitMenu` | `menu:` |

- どの付箋の操作かは、画面から受け取らず、IPC の送信元のウィンドウから決めます。画面は付箋ファイルのパスを知りません。
- API の型は preload の実装から作り（`export type MarkitApi = typeof api`）、[env.d.ts](../src/renderer/env.d.ts) で `window` に付けます。

### 1.5 状態の持ち方

| 情報 | 持つ場所 | 保存先 |
|---|---|---|
| 付箋の内容 | 付箋ファイルが正。画面は表示中の内容を持つ | 付箋ファイル（フォーカスを外したとき） |
| 保存していない編集 | メインプロセスの `draft`。入力のたびに画面から届く | 終了・フォルダ変更・アーカイブのときに付箋ファイルへ |
| 位置・サイズ・色・フォント・高さの自動調整 | `PostManager` | `status.json` の `posts` |
| 設定 | `PostManager` | `status.json` |
| 表示待ち、開けないファイル | `PostManager` | 保存しない（起動時にフォルダから調べ直す） |

### 1.6 主な流れ

**付箋を開く**

1. `PostManager.open()` が非表示のウィンドウを作る。色は URL のクエリで渡す。
2. 画面が `post:init` で内容・色・フォントなどを受け取り、描いてから `post:show` を送る。
3. メインプロセスがウィンドウを表示する。

**編集して保存する**

1. 入力のたびに `post:draft` で内容をメインプロセスに渡す（ファイルには書かない）。
2. フォーカスが外れると `post:save` を送る。メインプロセスは、付箋として扱えるファイルのままかを確かめ、中身が変わっていれば書き込む。

**外の変更を反映する**

- **付箋フォルダ全体の監視**（`index.ts` の `watchFolder`）: 増えたファイルや、直して開けるようになったファイルを見つける。書き込みが落ち着くまで 0.3 秒待つ。
- **付箋 1 枚ごとの監視**（`PostManager.open`）: 開いている付箋の内容の変更と削除を画面に反映する。

## 2. 技術スタック

版は主なものだけを、メジャーバージョンで書いています。正確な版は [package.json](../package.json) と `package-lock.json`、Node.js は [mise.toml](../mise.toml) を参照してください。

| 分野 | 使うもの | 補足 |
|---|---|---|
| 実行環境 | Electron 45 | |
| 言語 | TypeScript 7（tsgo） | `strict`。型チェックだけに使い、変換は Vite がする |
| 画面 | React 19、Sass | アイコンは Font Awesome、土台のスタイルは Bootstrap 3（`vendor/`） |
| Markdown | react-markdown、remark-gfm、remark-breaks、rehype-highlight | 色付けの配色は highlight.js の `github.css` |
| ファイルの監視 | chokidar 6 | |
| ビルド | electron-vite 6、Vite 8（Rolldown） | `src/` の main・preload・renderer を `out/` へ |
| lint | oxlint、oxlint-tsgolint | typescript-eslint は TypeScript 7 に対応していないため使わない |
| テスト | Playwright | 実際の Electron を起動する |
| 配布物 | @electron/packager、@electron/fuses、appdmg（macOS） | 手順は [リリース手順](release.md) |
| CI | GitHub Actions | 開発の進め方は [開発の流れ](factory.md) |

- **依存はすべて `devDependencies` に置く**: 使うコードはビルドで `out/` にまとめ、配布物に `node_modules` を入れないためです。
- **`overrides` で electron-vite の rolldown を ~1.4.0 に揃える**: 外すとビルドに失敗します。
- **tsconfig を 2 つに分ける**: Node.js で動くもの（`tsconfig.node.json`）と画面（`tsconfig.web.json`）です。main で DOM の型、画面で Node.js の型を使えないようにします。

## 3. 特筆すべきこと

### 3.1 ファイルと状態

- **読み書きの直前に毎回確かめる**: 付箋ファイルは、開いた後に外で差し替えられることがあります。保存の前と、変更を読む前に、大きさとリンク先を調べ直します（`closeReason`）。
- **自分の保存と外の変更を見分ける**: 付箋への入力で 1MB を超えたときは閉じない決まりです。保存した直後のサイズと更新日時を覚えておき、一致すれば自分の保存とみなします（`isTooLarge`）。
- **同じ内容なら書き込まない**: 更新日時が変わると、表示待ちの順番がずれるためです。
- **付箋の状態は `Map` で持つ**: `constructor` や `__proto__` という名前のファイルがあっても壊れないようにするためです。
- **フォルダ変更のとき、先に一覧から外す**: `close()` の後の `closed` は遅れて届きます。待たずに新しいフォルダを開くので、古い付箋を先に一覧から外さないと、上限に達したと誤って判定します（`closeAll`）。
- **監視の準備が終わったら、もう一度調べる**: 準備が終わる前に増えたファイルは、イベントが届かないことがあるためです。
- **アーカイブの増減は `raw` イベントでも受け取る**: 書き込みが落ち着く前に消えたファイルは、`add` も `unlink` も届かず、メニューに残ってしまうためです。

### 3.2 付箋の画面

- **最初から正しい色で描く**: IPC を待つと一瞬別の色で見えるので、色だけは URL で渡します。
- **入力欄は常に残す**: プレビュー中も `textarea` を隠すだけにします。高さの自動調整が入力欄の大きさで判断するためです。
- **入力の書き換えに `document.execCommand` を使う**: リストの続き、コードブロックの閉じ、画像を、取り消し（Cmd+Z）できる形で入れるためです。この方法ではカーソルまでスクロールしないので、同じ見た目の要素を作って位置を測り、スクロールします（`scrollCaretIntoView`）。
- **入力補助の計算は画面から切り離す**: [markdown-edit.ts](../src/renderer/markdown-edit.ts) は文字列だけを扱うので、アプリを起動せずにテストできます。
- **ヘッダーのホバーはメインプロセスが調べる**: ヘッダーはドラッグ領域で、CSS の `:hover` が効きません。カーソルの位置を定期的に調べ（付箋の近くでは 0.1 秒、それ以外は 0.3 秒ごと）、画面に知らせます。
  - ウィンドウの重なりの順は、`focus` と表示のたびに自前で並べ直して覚えます。付箋を前に出すコードを足すときは、`headerHover.raise()` も呼びます。
- **フォーカスを移すためのクリックを見分ける**: OS によって、フォーカスが移るのがマウスを押す前か後かが違います。押した時点のフォーカスと、フォーカスが来てからの時間（0.1 秒）の両方で判断します。

### 3.3 Markdown のプレビュー

- **重い内容は Worker で先に試す**: 10,000 文字を超える内容は、同じ変換を [preview-worker.ts](../src/renderer/preview-worker.ts) で試し、5 秒以内に終わったときだけ画面で変換します。画面と Worker で同じプラグインを使うよう、[markdown-plugins.ts](../src/renderer/markdown-plugins.ts) にまとめています。
  - 短い内容でも描画で例外が起きることがあるので、`ErrorBoundary` でプレーンテキストに切り替えます。
  - `decode-named-character-reference` は、ブラウザ向けの版が `document` を使い Worker で動かないので、`electron.vite.config.ts` の `alias` で別の版に差し替えます。
- **チェックリストは元の文字位置で書き換える**: リスト項目に元の Markdown での開始位置（`data-offset`）を持たせ、その位置の `[ ]` だけを書き換えます。Worker で確かめているあいだは古いプレビューが出ていて位置がずれるので、切り替えません。
- **画像は専用のプロトコルで読む**: 画面には `file:` の読み込みを許さず、`post-image:` が付箋フォルダの中の画像だけを返します。

### 3.4 取り込み画像の片付け

付箋と画像の対応は記録せず、片付けるときにファイル名が書かれているかを探します。

| | 完全に削除するとき | 設定の「片付ける...」 |
|---|---|---|
| 関数 | `findPostImages` | `findUnusedImages` |
| 候補 | その付箋に書かれている画像 | `images` フォルダの直下の画像 |
| 使われているかを調べる場所 | 付箋フォルダの直下と `archive` | 付箋フォルダの中すべて（サブフォルダも） |
| 読めないファイルがあるとき | 確かめられない画像を残す | 何も消さない |

- どちらも、候補にするのはアプリが付ける形の名前の画像だけです。保存していない編集も調べ、確認ダイアログを閉じた後、消す直前にもう一度調べます。
- 文字コードによらず探せるよう、ファイルを 1 バイトずつ文字にして、ASCII のファイル名を探します。

### 3.5 macOS と Windows の違い

| | macOS | Windows |
|---|---|---|
| メニュー | アプリケーションメニュー | トレイ。ショートカットを効かせるため、アプリケーションメニューも見えない形で作る |
| 二重起動 | OS が防ぐ | `requestSingleInstanceLock` で防ぎ、先に動いているほうへ引数を渡す |
| 付箋が 0 枚のとき | メニューだけが残る | タスクバーに残るよう、メニューのウィンドウを出す |
| ジャンプリスト | なし | `--markit-task=` の引数付きで起動する |
| ウィンドウの位置とサイズ | そのまま復元する | 拡大率が 100% 以外だと 1px 前後ずれるので、差し引いて合わせ直す |

chokidar 6 は、`ignored` に区切りを `/` に揃えたパスを渡します。Windows では `path.normalize` で戻してから比べます。

### 3.6 アプリの更新

Electron の `autoUpdater` は使わず、自前で入れ替えます。どちらの OS でも、アプリの隣に作業用のフォルダ（`.markit-update-` で始まる名前）を作ります。同じドライブの中なら、名前の変更だけで入れ替えられるためです。

- **macOS**: 動いたまま入れ替えられるので、dmg から取り出して確かめ、名前を変えて入れ替えてから再起動します。
- **Windows**: 動いているフォルダは入れ替えられないので、PowerShell に任せて終了します。
  1. 展開と確認を済ませ、PowerShell を起動する。markit と一緒に終わらされないよう、間に 1 つプロセスを挟む。
  2. PowerShell が待ち始めた印（`ready`）を見てから、入れ替えてよい印（`go`）を書き、markit を終了する。
  3. PowerShell がフォルダごと入れ替えて起動する。失敗したら元に戻し、理由を `error.txt` に残す。
  4. 次に起動した markit が、`userData` の `update.json` を見て後片付けをし、失敗していれば知らせる。
- Electron の `fs` は `app.asar` をフォルダとして扱い、アプリのフォルダを消せません。削除には macOS では `rm`、Windows では PowerShell を使います。

### 3.7 テスト

- **本物のデータに触れない**: ビルド結果を一時ディレクトリにコピーして起動します（[fixtures.ts](../test/fixtures.ts)）。既定の付箋フォルダは `out/main` からの相対パスなので、コピーした先の `posts` を使います。
- **作業中のアプリからフォーカスを奪わない**: [no-focus.cjs](../test/no-focus.cjs) が `show()`・`focus()`・`getFocusedWindow()` を差し替えます。そのため、OS の本物のフォーカスの動きはテストできません。
- **直列で動かす**: 手元では 1 つずつ実行します。CI の Windows では 4 つのランナーに分けます。

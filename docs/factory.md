# 開発の流れ（ソフトウェアファクトリー）

markit の開発は、Issue を書いて頼むと Claude が GitHub Actions の上で実装し、人が判断しながら公開まで進める形にしています。この仕組みを「ファクトリー」と呼びます。

この文書は、流れの全体と用語をまとめたものです。起動の条件や権限の細かいところは、各ワークフローの先頭のコメントと、`.claude/skills/` の手順書に書いてあります。

## 流れ

人がするのは、頼む、判断する、マージする、リリースを始める、の 4 つです。どれも github.com の画面でできます。

```mermaid
flowchart TD
  ask["<b>頼む</b><br>Issue に /implement"]:::human
  implement["<b>実装</b><br>ドラフト PR を作る"]:::factory
  auto["<b>レビュー</b>と自動チェック"]:::factory
  judge{"直すところが<br>あるか"}:::human
  fix["<b>修正</b><br>同じ PR に push する"]:::factory
  merge["<b>マージする</b>"]:::human
  startPrepare["release-prepare のボタンを押す"]:::human
  prepare["<b>リリース準備</b><br>版を上げ、ノートを書き、PR を作る"]:::factory
  notes["ノートを確かめてマージし、<br>release のボタンを押す"]:::human
  release["<b>公開</b><br>E2E を全件回し、配布物を公開する"]:::factory

  ask --> implement
  implement -. "決められないときは質問" .-> ask
  implement -- "自動で始まる" --> auto
  auto --> judge
  judge -- "ある: PR に /fix" --> fix
  fix --> judge
  judge -- "ない" --> merge
  merge --> startPrepare --> prepare --> notes --> release

  classDef human fill:#fff3d6,stroke:#b7791f,color:#1a1a1a
  classDef factory fill:#dbeafe,stroke:#2563eb,color:#1a1a1a
```

黄色が人、青がファクトリーのすることです。

1. **頼む**: Issue を書き、`/implement` とコメントします。後ろに補足の指示も書けます。
   - 手元の Claude Code で `/draft-issue <アイデア>` を使うと、聞き取りを受けながら Issue を書けます。
   - 決まっていないことがあると、Claude は実装せずに質問を書き、`needs-human` ラベルを付けて終わります。`/implement` に続けて回答を書くと、もう一度始まります。
2. **判断する**: ドラフト PR ができると、別の Claude のレビューと自動チェックが始まります。結果を見て、直すところがあれば PR に `/fix` と指示を書きます。
   - `/fix` には、E2E（`e2e-win` と `e2e-mac`）の失敗のログも渡ります。`/fix E2E の失敗を直して` のように頼めます。
   - 修正の後、レビューは自動ではやり直しません。もう一度見てほしいときは `/review` と書きます。
   - macOS の E2E は自動では動きません。必要なら [e2e-mac](https://github.com/nakahashi/markit/actions/workflows/e2e-mac.yml) の Run workflow を、PR のブランチを選んで押します。
   - `needs-local-check` ラベルは、アプリの挙動が変わる PR の印です。PR の「ローカルで確かめること」を見て、手元で確かめるかを決めます。
3. **マージする**: PR のドラフトを外してマージします。対応する Issue も閉じます。
4. **リリースを始める**: 公開したい変更がたまったら、`release-prepare` と `release` を順に動かします。手順は [リリース手順](release.md) にあります。

迷ったときは、Issue や PR に `@claude` を含むコメントを書くと相談できます。返事だけで、コードは変わりません。

## 用語と markit での対応

用語は、ソフトウェアファクトリーの解説記事「[AI駆動開発の次の段階: ソフトウェアファクトリー](https://qiita.com/Syoitu/items/9364a0a175893bb15219)」に合わせています。

### タスクと実行

| 用語 | 意味 | markit では |
|---|---|---|
| タスク | ファクトリーがこなす仕事の種類 | [下の表](#タスクの一覧)の 6 つ |
| トリガー | 実行を始めるきっかけ | Issue・PR へのコメント、Actions のボタン、PR の作成とドラフト解除。定期実行はない |
| 実行 | 1 つのタスクを 1 回動かしたもの。人を待たずに終わる | GitHub Actions の 1 回の実行。続きは、人の次のコメントで新しい実行として始まる |
| ランナー | 実行が動く使い捨てのマシン | GitHub が用意するマシン。Claude は Ubuntu で動く。E2E と配布物の作成は macOS と Windows |

ランナーには何も残らないので、次の実行に伝わるのは、Issue・PR とそのコメント、ブランチのコミットに書かれたことだけです。

### サービス

| 用語 | 役割 | markit では |
|---|---|---|
| チケットトラッカー | 人が仕事を頼み、エージェントとやりとりする場所 | GitHub Issues |
| チケットソース | ファクトリーの外からチケットを作るもの | なし。人が Issue を書く |
| Git ホスト | ブランチ、PR、レビューの置き場所 | GitHub |
| オーケストレーター | トリガーを受けて実行を始め、状態を記録する | GitHub Actions。コメントの入口は [factory.yml](../.github/workflows/factory.yml) の 1 つで、書いた言葉からタスクを選ぶ |
| オブザーバビリティ基盤 | 実行の中身を人が確かめる場所 | 専用のものはなく、Actions の実行ページを見る。コメントで始めたタスクとレビューは、結果や失敗が Issue・PR にもコメントで届く |

## タスクの一覧

Claude が動くタスクです。コメントとボタンで動かせるのは、リポジトリのオーナーだけです。

| タスク | トリガー | 結果 | 定義 |
|---|---|---|---|
| 実装 | Issue に `/implement` | ドラフト PR。決められなければ質問 | [ワークフロー](../.github/workflows/factory-implement.yml)・[手順書](../.claude/skills/implement-issue/SKILL.md) |
| レビュー | 実装の PR の作成とドラフト解除（自動）、PR に `/review` | 「マージ可・要修正・要判断」の判定と指摘のコメント | [ワークフロー](../.github/workflows/factory-review.yml)・[手順書](../.claude/skills/review-pr/SKILL.md) |
| 修正 | 実装の PR に `/fix` | 同じ PR への push。決められなければ質問 | [ワークフロー](../.github/workflows/factory-fix.yml)・[手順書](../.claude/skills/fix-pr/SKILL.md) |
| 会話 | Issue・PR に `@claude` を含むコメント | 返事のコメント | [ワークフロー](../.github/workflows/factory-chat.yml)・[手順書](../.claude/skills/factory-chat/SKILL.md) |
| リリース準備 | `release-prepare` のボタン | 版の番号とリリースノートの PR | [ワークフロー](../.github/workflows/release-prepare.yml)・[手順書](../.claude/skills/write-release-notes/SKILL.md) |
| 振り返り | `factory-retro` のボタン | 手順書などの改善案をまとめた Issue。なければ作らない | [ワークフロー](../.github/workflows/factory-retro.yml)・[手順書](../.claude/skills/retro/SKILL.md) |

レビューと修正の対象は、実装タスクが作った PR（ブランチが `factory/issue-<番号>`）だけです。

## ブレーキ

記事では、ファクトリーの成果物を信頼できるようにする確認を「ブレーキ」と呼びます。

| ブレーキ | markit では | 通らないとき |
|---|---|---|
| 自動チェック | 型チェック、lint、ビルド（[pr-check](../.github/workflows/pr-check.yml)）。すべての PR で動く | マージできない（必須チェック `ci-passed`。管理者は例外にできる） |
| 自動チェック（E2E） | Windows の全件（[e2e-win](../.github/workflows/e2e-win.yml)）。アプリのコード、テスト、依存やビルドの設定を変えた PR で動く | 必須ではないので、人が結果を見て決める |
| 自動レビュー | 実装とは別の Claude が、差分と受け入れ条件を突き合わせる。テストは動かさない | 人が判定を見て決める |
| 人のレビュー | マージと公開は、必ず人がする | マージしない |
| 公開前の確認 | `release` が、macOS と Windows の E2E を全件回す | 公開されない |

Claude にできることも絞っています。

- 実装と修正の Claude が push できるのは、担当する `factory/issue-<番号>` のブランチだけです。マージや、Issue を閉じることはできません。
- ワークフロー（`.github/`）、Claude の設定と手順書（`.claude/`）、`package.json` などの依存・ビルド・lint の設定は変えられません。
- レビュー、会話、振り返りの Claude は、コードを変えられません。

## ファクトリー自体を直す

ワークフローや手順書の変更は `/implement` では頼めないので、Claude Code に直接頼んで PR にします。依存やビルドの設定を変えるときも同じです。

同じ手戻りが続いていると感じたら、[factory-retro](https://github.com/nakahashi/markit/actions/workflows/factory-retro.yml) の Run workflow を押します。できた Issue から採用する提案を選び、「#番号 の提案 2 を直して」のように Claude Code に頼みます。

タスクや起動のしかたを変えたら、この文書も合わせて直します。

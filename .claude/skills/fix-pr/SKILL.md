---
name: fix-pr
description: ファクトリーが作った markit の PR に付いた指摘を直して、同じブランチへ push する。ファクトリー（GitHub Actions の factory-fix.yml）が、PR への `@claude` コメントを受けて `/fix-pr <PR番号> <コメントURL>` で起動する。指摘の解釈が割れるものは直さず、質問をコメントして人に戻す。
disable-model-invocation: true
argument-hint: "<PR番号> <コメントURL>"
---

# PR の指摘を直して push する

引数は `$ARGUMENTS`。1 つめが PR 番号、2 つめが起動したコメントの URL。以下では PR 番号を `<PR>` と書く。
GitHub Actions（Ubuntu）の上で、人と対話できない状態で動く。
迷ったときに聞く相手はいないので、判断が割れるものは直さずに PR へ戻す。

作業ツリーには、ワークフローが PR のブランチ（`factory/issue-<番号>`）を checkout 済み。
ブランチは作らない、切り替えない。

## 守ること

- マージしない。PR を閉じない。Issue を閉じない
- 修正は指摘の範囲に絞る。ついでのリファクタリングや、指摘されていない箇所の手直しはしない
- `CLAUDE.md` の決め事（コミットメッセージの書式、`#` の private メンバーなど）に従う
- `vendor/` と `posts/` は編集しない
- `.github/workflows/` と `.claude/` は、指摘が明示的に求めない限り変更しない
- PR のブランチ以外（特に `main`）へ push しない。force push しない。履歴を書き換えない（amend や rebase をしない）

## 手順

### 1. 指摘を読む

- 起動したコメント: `/tmp/factory-fix/comment.json`（ワークフローがイベントから書き出したもの）
  - `body` が指摘の本文。レビューコメント（コードの行に付いたもの）なら `path`、`line`、`diff_hunk` で場所が分かる
  - `html_url` が引数のコメント URL と一致することを確かめる
- 未解決のレビュースレッド: `/tmp/factory-fix/review-threads.json`
  - `threads` が未解決のスレッドの一覧。`hasNextPage` が true なら取りこぼしがあるので、結果コメントにそう書く
  - `isOutdated` が true のスレッドは、その後のコミットで行が変わっている。今のコードで当てはまるか確かめてから扱う
- PR: `gh pr view <PR> --comments` で本文と会話のコメントを読む。`gh pr diff <PR>` で今の差分を見る
  - これまでのファクトリーの結果コメントや、人の返答（質問への回答など）もここにある
- 対応 Issue: PR 本文の `Closes #<番号>` から番号を取り、`gh issue view <番号> --comments` で受け入れ条件と「やらないこと」を確かめる
- `CLAUDE.md` の「E2E テストの選び方」「注意点」「決め事」を確かめる
- 指摘に関係するコードと既存のテスト（`test/*.spec.ts`）を読む

直す対象は、起動したコメントで頼まれたこと。起動したコメントが「未解決の指摘を直して」のように
スレッドを指しているときは、未解決のスレッドのうち人（ファクトリー自身でない）が書いた指摘も対象にする。

### 2. 直せるか判断する

次のどれかに当たる場合は、直さない（手順 2a へ）。

- 指摘が曖昧で解釈が複数に割れ、どれを選ぶかで挙動が大きく変わる
- 指摘に従うと、Issue の受け入れ条件そのもの（または「やらないこと」）を変えることになる
- 指摘どうし、または指摘と `docs/spec.md` が矛盾していて、どれに従うべきか決められない
- 1 つの PR の修正として収まらない大きさである

軽い迷い（後から戻せる選択。名前の付け方、細かい表示の文言、内部の構造など）は、妥当な仮定を置いて進める。
置いた仮定はすべて控えておき、結果コメントに書く。

#### 2a. 人に戻す

1. PR にコメントする。本文は `/tmp/` の下のファイルに書き、`gh pr comment <PR> --body-file <ファイル>` で送る。次の形で書く

   ```markdown
   ファクトリーの修正タスクです。次の点が決まっていないため、修正を止めました（起動したコメント: <コメントURL>）。

   ## 質問 1: <何が決まっていないか>

   選択肢:
   - A: <内容> — 影響: <挙動・範囲・テストへの影響>
   - B: <内容> — 影響: <…>

   推奨: <A か B と理由。判断材料が足りなければ「なし」>

   決まったら、この PR に `@claude` を含めて回答をコメントしてください。
   ```

2. `needs-human` ラベルを付ける。ワークフローは「この実行の間に `needs-human` が付けられたか」で結果を確かめるので、
   すでに付いているときは一度外してから付け直す
   - 付いていないとき: `gh pr edit <PR> --add-label needs-human`
   - 付いているとき: `gh pr edit <PR> --remove-label needs-human` のあと `gh pr edit <PR> --add-label needs-human`
3. ここで終了する。コミットも push もしない

### 3. 直す

1. 依存を入れる: `npm ci --force --ignore-scripts`
   - Linux では macOS 専用の依存とネイティブモジュールのスクリプトを動かせないため、この形で入れる（`ci.yml` と同じ）
2. `git branch --show-current` で、PR のブランチ（`factory/issue-<番号>`）にいることを確かめる
3. 指摘を 1 つずつ直す
4. アプリの挙動を変える修正では、E2E テスト（`test/*.spec.ts`）を追加・更新する
   - どのテストを足すかは指摘の内容と `CLAUDE.md` の表に従う
   - この環境（Ubuntu）では Electron の E2E は回せない。テストは書くが実行はしない
5. 次の 3 つを回し、すべて通るまで直す
   - `npm run typecheck`
   - `npm run lint`（自動で直せるものは `npm run lint:fix`）
   - `npm run build`

### 4. コミットして push する

1. 変更したファイルだけを `git add <パス>` で加える（`git add -A` や `git add .` は使わない）。`git status` で余計なファイルが入っていないか確かめる
2. `.gitmessage.txt` の書式でコミットする（先頭に絵文字、件名と本文の間は空行）。件名は日本語で、何を直したかを書く。
   本文に、起動したコメントの URL を書く
3. `git push origin <PR のブランチ>`

### 5. 結果を PR にコメントする

1. 本文を `/tmp/` の下のファイルに書き、`gh pr comment <PR> --body-file <ファイル>` で送る。次の形

   ```markdown
   ファクトリーの修正タスクです。指摘を直して push しました（起動したコメント: <コメントURL>、コミット: <短い SHA>）。

   ## 直したこと

   <指摘ごとに、どう直したか。レビュースレッドへの対応なら、そのスレッドの URL を添える>

   ## 仮定したこと

   <指摘に書かれておらず、自分で決めたこと。なければ「なし」>

   ## 実行したテスト

   - `npm run typecheck` / `npm run lint` / `npm run build`: 通過
   - E2E: 未実行（ファクトリーは Ubuntu で動くため Electron の E2E を回せない）
   - 追加・更新した E2E: <テスト名。なければ「なし」とその理由>

   ## ローカルで確かめること

   <手元の Mac で回すテスト（CLAUDE.md の表から選んだ `-g` の指定、または全件）と、
   `npm run dev` して行う操作の手順を番号付きで具体的に書く。何をすると、何が見えれば OK か>
   ```

   - 末尾に `🤖 Generated with [Claude Code](https://claude.com/claude-code)` を付ける
2. `needs-human` が付いていれば外す: `gh pr edit <PR> --remove-label needs-human`
3. 修正がアプリの挙動を変えるもの（`src/`、`index.html`、依存やビルドの設定などを変えたもの）なら、
   `gh pr edit <PR> --add-label needs-local-check` でラベルを付ける（すでに付いていればそのまま）
4. レビュースレッドは解決済みにしない。PR もドラフトのまま、マージしない

## 途中で止まったとき

typecheck / lint / build がどうしても通らない、または直している途中で手順 2 の条件に当たると分かった場合は、
コミットも push もせず、手順 2a と同じ形で PR にコメントし（何を試して何が詰まったかも書く）、
`needs-human` を付ける（付いていれば付け直す）。作業ツリーの変更は残したままでよい（ランナーごと消える）。

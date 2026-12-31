#!/usr/bin/env bash
# ファクトリーの振り返りの材料を GitHub から集める。使い方: retro-collect.sh <開始時刻（UTC の ISO 8601）>
# factory-retro.yml が、Claude を起動する前に動かす。読み取りだけなので、手元でも試せる（GH_TOKEN と REPO が要る）
#
# 出力（RETRO_DIR。既定は /tmp/factory-retro）
# - prs.json: 期間中に動きのあったファクトリーの PR と、その対応 Issue・コメント・レビュー
# - runs.json: 期間中のファクトリーの実行
# - failures.txt: 失敗した実行のエラーと、Claude が止まった理由
# - stats.json: 報告に載せる数字
# - past-retros.json: これまでの振り返りの Issue（新しい 5 件）と、そこでのオーナーの返事
# - changes.txt: 期間中の指示書とワークフローの変更。リポジトリの中で動かし、履歴が要る（checkout は fetch-depth: 0）
set -euo pipefail

since=$1
dir=${RETRO_DIR:-/tmp/factory-retro}
tmp=$(mktemp -d)
mkdir -p "$dir"

# 公開リポジトリなので、コメントは誰でも書ける。オーナーと、ファクトリーの bot が書いたものだけを渡す
# REST の login は bot に [bot] が付き、人のアカウントでは名乗れない
trusted='["\($owner)", "claude[bot]", "github-actions[bot]"]'
owner=${REPO%%/*}

comments() {
  gh api --paginate "$1" | jq -s --arg owner "$owner" "
    [add[]? | select(.user.login as \$login | $trusted | index(\$login))
      | {author: .user.login, url: .html_url, createdAt: (.created_at // .submitted_at), path, line, state, body}
      | with_entries(select(.value != null and .value != \"\"))]"
}

# --- PR ---
gh pr list -R "$REPO" --state all --search "head:factory/issue- updated:>=$since" --limit 200 \
  --json number,title,body,url,state,isDraft,headRefName,createdAt,mergedAt,closedAt,isCrossRepository \
  | jq '[.[] | select((.isCrossRepository | not) and (.headRefName | test("^factory/issue-[0-9]+$"))) | del(.isCrossRepository)] | sort_by(.number)' \
  > "$tmp/prs.json"

: > "$tmp/details.jsonl"
while read -r number issue; do
  # 1 件ずつ待つと遅いので、PR ごとに 5 つを同時に取る。どれかが失敗したら全体を失敗にする
  pids=()
  comments "repos/$REPO/issues/$number/comments?per_page=100" > "$tmp/conversation.json" & pids+=($!)
  comments "repos/$REPO/pulls/$number/comments?per_page=100" > "$tmp/inline.json" & pids+=($!)
  comments "repos/$REPO/pulls/$number/reviews?per_page=100" > "$tmp/reviews.json" & pids+=($!)
  comments "repos/$REPO/issues/$issue/comments?per_page=100" > "$tmp/issue-comments.json" & pids+=($!)
  gh api "repos/$REPO/issues/$issue" | jq '{number, title, url: .html_url, author: .user.login, body}' > "$tmp/issue.json" & pids+=($!)
  for pid in "${pids[@]}"; do wait "$pid"; done
  jq -n -c --argjson number "$number" \
    --slurpfile conversation "$tmp/conversation.json" --slurpfile inline "$tmp/inline.json" \
    --slurpfile reviews "$tmp/reviews.json" --slurpfile issue "$tmp/issue.json" \
    --slurpfile issueComments "$tmp/issue-comments.json" \
    '{number: $number, issue: ($issue[0] + {comments: $issueComments[0]}),
      comments: $conversation[0], reviewComments: $inline[0], reviews: $reviews[0]}' >> "$tmp/details.jsonl"
done < <(jq -r '.[] | "\(.number) \(.headRefName | ltrimstr("factory/issue-"))"' "$tmp/prs.json")

jq --slurpfile details "$tmp/details.jsonl" \
  'map(. as $pr | . + ($details[] | select(.number == $pr.number)))' "$tmp/prs.json" > "$dir/prs.json"

# --- 実行 ---
# 種類は、factory.yml では run-name の先頭（/implement など）、PR の作成時に自動で動くレビューではワークフロー名で分かる
for workflow in factory.yml factory-review.yml; do
  gh run list -R "$REPO" --workflow "$workflow" --created ">=$since" --limit 500 \
    --json databaseId,displayTitle,conclusion,createdAt,url,workflowName
done | jq -s '[add[]
    | select(.conclusion != "skipped" and .conclusion != "")
    | . + {kind: (if .workflowName == "factory-review" then "自動レビュー"
        else (.displayTitle | capture("^(?<kind>/implement|/fix|/review|@claude) #(?<n>[0-9]+)") // {kind: "その他"} | .kind) end),
      number: ((.displayTitle | capture("^\\S+ #(?<n>[0-9]+)") | .n | tonumber) // null)}
    | del(.workflowName)] | sort_by(.createdAt)' > "$dir/runs.json"

# --- 失敗した実行 ---
# ログは長いので、エラーの行と、「Show why Claude stopped」が出す Claude の終わり方だけを抜き出す
: > "$dir/failures.txt"
while IFS=$'\t' read -r id url title; do
  {
    echo "## $title"
    echo "$url"
    if gh run view "$id" -R "$REPO" --log > "$tmp/run.log" 2> /dev/null; then
      sed -E $'s/^[^\t]*\t[^\t]*\t[^ ]+ //' "$tmp/run.log" | awk '
        /^##\[error\]/ { print; next }
        /^終わり方: / { rest = 60 }
        rest > 0 { print; rest-- }'
    else
      echo "（ログは残っていません）"
    fi
    echo
  } >> "$dir/failures.txt"
done < <(jq -r 'map(select(.conclusion != "success")) | .[-20:][] | [.databaseId, .url, .displayTitle] | @tsv' "$dir/runs.json")

# --- 数字 ---
# 指摘の件数は、自動レビューのコメントの見出し（### 1. [重大] …）を数える
jq -n --arg since "$since" --slurpfile prs "$dir/prs.json" --slurpfile runs "$dir/runs.json" '
  def rate($n; $d): if $d == 0 then null else ($n * 100 / $d | round) end;
  $prs[0] as $prs | $runs[0] as $runs
  | ($runs | map(select(.kind == "/implement") | .number) | unique) as $asked
  | ($prs | map(.issue.number)) as $withPr
  | ($prs | map(select(.createdAt >= $since))) as $created
  | {
      since: $since,
      runs: ($runs | group_by(.kind) | map({key: .[0].kind, value: {total: length, success: map(select(.conclusion == "success")) | length}}) | from_entries),
      issuesImplemented: ($asked | length),
      issuesWithPr: ($asked | map(select(. as $n | $withPr | index($n))) | length),
      prsCreated: ($created | length),
      prsMerged: ($created | map(select(.mergedAt)) | length),
      reviewFindings: ([$prs[] | .comments[]
        | select(.createdAt >= $since and (.body | startswith("ファクトリーの自動レビューです。")))
        | .body | scan("(?m)^### [0-9]+\\. \\[([^\\]]+)\\]") | .[0]]
        | group_by(.) | map({key: .[0], value: length}) | from_entries),
      fixesPerPr: ($runs | map(select(.kind == "/fix")) | group_by(.number) | map({key: "#\(.[0].number)", value: length}) | from_entries)
    }
  | . + {prCreationRatePercent: rate(.issuesWithPr; .issuesImplemented), mergeRatePercent: rate(.prsMerged; .prsCreated)}
' > "$dir/stats.json"

# --- これまでの振り返り ---
# 採用しなかった提案を、また出さないようにする。Issue は factory-retro.yml が github.token で作るので、作者で絞れる
gh api --paginate "repos/$REPO/issues?creator=github-actions%5Bbot%5D&state=all&per_page=100" \
  | jq -s '[add[]? | select((.pull_request | not) and (.title | startswith("ファクトリーの振り返り ")))
      | {number, title, url: .html_url, state, stateReason: .state_reason, createdAt: .created_at, body}] | .[:5]' > "$tmp/retros.json"
: > "$tmp/retros.jsonl"
while read -r number; do
  comments "repos/$REPO/issues/$number/comments?per_page=100" > "$tmp/retro-comments.json"
  jq -c --argjson number "$number" --slurpfile comments "$tmp/retro-comments.json" \
    '.[] | select(.number == $number) | . + {comments: $comments[0]}' "$tmp/retros.json" >> "$tmp/retros.jsonl"
done < <(jq -r '.[].number' "$tmp/retros.json")
jq -s . "$tmp/retros.jsonl" > "$dir/past-retros.json"

# --- 指示書とワークフローの変更 ---
# もう直した問題を提案しないように、いつ何を直したかを渡す。ワークフローは長いので、メッセージとファイル名だけにする
{
  echo "# 指示書（CLAUDE.md・docs・スキル）の変更"
  echo
  TZ=UTC git log --no-merges --since="$since" --date=iso-strict-local --format='## %h %cd%n%B' --patch --unified=1 \
    -- CLAUDE.md 'docs/*.md' ':(exclude)docs/releases' .claude/skills
  echo
  echo "# ワークフローとスクリプトの変更"
  echo
  TZ=UTC git log --no-merges --since="$since" --date=iso-strict-local --format='## %h %cd%n%B' --name-only -- .github
} > "$dir/changes.txt"

rm -rf "$tmp"
echo "PR $(jq length "$dir/prs.json") 件、実行 $(jq length "$dir/runs.json") 件"

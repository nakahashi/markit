#!/usr/bin/env bash
# リリースの準備をコミットして push し、PR を作る。使い方: release-pr.sh <タグ>
# release-prepare.yml が、Claude の Stop フック（ノートを書き終えて止まるとき）として動かす。
# Claude に git や gh を任せると、決めた形と違うコマンドを試して PR を作らずに終わることがあったため
#
# - ノートが足りなければ、1 回だけ終了コード 2 で終わり、標準エラーの内容を Claude に伝えて続けさせる
# - それ以外の失敗は Claude には直せないので、publish.log に残して終わる。結果はワークフローの Check result が確かめる
set -uo pipefail

tag=$1
dir=${RELEASE_PREPARE_DIR:-/tmp/release-prepare}
notes="docs/releases/$tag.md"
body="$dir/pr-body.md"
input=$(cat)

# PR を作った後にもう一度止まったときは、何もしない
if [ -e "$dir/published" ]; then
  exit 0
fi

problem=''
if [ ! -s "$notes" ]; then
  problem="$notes がまだありません。Write ツールで書いてください。"
elif [ ! -s "$body" ] || grep -qF '<!-- omitted -->' "$body"; then
  problem="$body の <!-- omitted --> が残っています。載せなかった PR の一覧に置き換えてください。"
fi
if [ -n "$problem" ]; then
  echo "$problem" >> "$dir/publish.log"
  if [ "$(jq -r '.stop_hook_active // false' <<< "$input")" = true ]; then
    exit 0
  fi
  echo "$problem" >&2
  exit 2
fi

publish() {
  set -e
  local staged expected
  git add -- "$notes" docs/spec.md package-lock.json package.json
  staged=$(git diff --cached --name-only --no-renames | LC_ALL=C sort)
  expected=$(printf '%s\n' "$notes" docs/spec.md package-lock.json package.json | LC_ALL=C sort)
  if [ "$staged" != "$expected" ]; then
    echo "コミットに入るファイルが、想定した 4 つと違います"
    echo "$staged"
    return 1
  fi
  git commit -F "$dir/commit-message.txt"
  git push origin "release/$tag"
  gh pr create --base main --head "release/$tag" --title "🆙 $tag" --body-file "$body"
}

# set -e を効かせるため、if の条件にせずサブシェルで動かして終了コードを見る
(publish) >> "$dir/publish.log" 2>&1
if [ $? -eq 0 ]; then
  touch "$dir/published"
fi
exit 0

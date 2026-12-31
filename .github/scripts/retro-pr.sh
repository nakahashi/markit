#!/usr/bin/env bash
# 振り返りの改善案を確かめ、コミットして push し、PR を作る。使い方: retro-pr.sh <ブランチ名>
# factory-retro.yml が、Claude の Stop フック（書き終えて止まるとき）として動かす。仕組みは release-pr.sh と同じ
#
# Claude が直すのは作業ツリーではなく、$dir/edit に置いた写し。ここで確かめてから作業ツリーへ戻す
#   Claude Code は .claude/ への書き込みを、許可リストにあっても止めるため
# - 直せる問題があれば、1 回だけ終了コード 2 で終わり、標準エラーの内容を Claude に伝えて続けさせる
# - 結果は $dir/result（pr か none）に書き、ワークフローの Check result が確かめる
set -uo pipefail

branch=$1
dir=${RETRO_DIR:-/tmp/factory-retro}
edit="$dir/edit"
report="$dir/report.md"
input=$(cat)

if [ -e "$dir/result" ]; then
  exit 0
fi

# 写しの場所と、作業ツリーの場所の対応
target_of() {
  case "$1" in
    CLAUDE.md) echo CLAUDE.md ;;
    docs/*) echo "$1" ;;
    skills/*) echo ".claude/$1" ;;
  esac
}

# スキルの先頭の設定（--- で囲んだ部分）には、使えるツールの許可やフックも書ける
frontmatter() {
  awk 'NR == 1 && $0 != "---" { exit } { print } NR > 1 && $0 == "---" { exit }' "$1"
}

changed=()
problems=()
while IFS= read -r file; do
  target=$(target_of "$file")
  if [ -z "$target" ] || [ -L "$edit/$file" ] || [ ! -f "$target" ]; then
    problems+=("$file は、もとからあるファイルではありません。中身を既存のファイルに移し、$file は空にしてください。")
    continue
  fi
  if cmp -s "$edit/$file" "$target"; then
    continue
  fi
  if [ "$(frontmatter "$edit/$file")" != "$(frontmatter "$target")" ]; then
    problems+=("$file の先頭の設定（--- で囲んだ部分）は変えられません。もとに戻してください。")
  fi
  changed+=("$file")
# 空のファイルは消したものとして扱う（Claude はファイルを消せないため）。既存のファイルを空にしたときは、変更に含めない
done < <(cd "$edit" && find . ! -type d ! -empty | sed 's|^\./||' | LC_ALL=C sort)

if [ ! -s "$report" ]; then
  problems+=("$report がまだありません。Write ツールで書いてください。")
else
  # 提案ごとに、見出しから次の見出しまでの間に根拠のリンクがあるかを見る
  read -r proposals unsourced < <(awk '
    function close_one() { if (open && !linked) missing++; open = 0 }
    /^### 提案 [0-9]+/ { close_one(); count++; open = 1; linked = 0; next }
    /^##? / { close_one() }
    open && /https:\/\/github\.com\/[^ )]+\/(pull|issues|actions\/runs)\/[0-9]+/ { linked = 1 }
    END { close_one(); print count + 0, missing + 0 }' "$report")
  if [ "${#changed[@]}" -gt 0 ]; then
    [ "$proposals" -ge 1 ] || problems+=("ファイルを直していますが、報告に「### 提案 1: …」の形の提案がありません。")
    [ "$proposals" -le 5 ] || problems+=("提案が $proposals 件あります。5 件以内に絞り、外した分の編集も戻してください。")
    [ "$unsourced" -eq 0 ] || problems+=("根拠のリンク（PR・Issue・実行の URL）がない提案が $unsourced 件あります。")
  elif [ "$proposals" -gt 0 ]; then
    problems+=("提案が書かれていますが、$edit の中のファイルが直されていません。")
  elif ! grep -qF '提案なし' "$report"; then
    problems+=("改善案がないときは、報告に「提案なし」と書いてください。")
  fi
fi

if [ "${#problems[@]}" -gt 0 ]; then
  printf '%s\n' "${problems[@]}" | tee -a "$dir/publish.log" >&2
  if [ "$(jq -r '.stop_hook_active // false' <<< "$input")" = true ]; then
    exit 0
  fi
  exit 2
fi

if [ "${#changed[@]}" -eq 0 ]; then
  echo none > "$dir/result"
  exit 0
fi

publish() {
  set -e
  local file target today
  today=$(TZ=Asia/Tokyo date +%Y-%m-%d)
  git switch -c "$branch"
  for file in "${changed[@]}"; do
    target=$(target_of "$file")
    cat "$edit/$file" > "$target"
    git add -- "$target"
  done
  {
    echo "⚡️ ファクトリーの振り返りから指示書を直す（${today}）"
    echo
    grep -E '^### 提案 [0-9]+' "$report" | sed -E 's/^### /- /'
  } > "$dir/commit-message.txt"
  {
    printf '## 対応 Issue\n\nなし\n\n'
    cat "$report"
    printf '\n\n## 実行したテスト\n\nなし（ドキュメントとスキルだけの変更）\n\n'
    printf '🤖 Generated with [Claude Code](https://claude.com/claude-code)\n'
  } > "$dir/pr-body.md"
  git commit -F "$dir/commit-message.txt"
  git push origin "$branch"
  gh pr create --base main --head "$branch" \
    --title "$(head -n 1 "$dir/commit-message.txt")" --body-file "$dir/pr-body.md"
}

# set -e を効かせるため、if の条件にせずサブシェルで動かして終了コードを見る
(publish) >> "$dir/publish.log" 2>&1
if [ $? -eq 0 ]; then
  echo pr > "$dir/result"
fi
exit 0

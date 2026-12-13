#!/usr/bin/env bash
# Stop フック: Claude が作業を終える前に lint と型チェックを実行する。
# 失敗したら exit 2 で出力を Claude に返し、修正を続けさせる。
set -u

input=$(cat)

# フックの差し戻しで再開したターンでは再実行しない（無限ループ防止）
if [ "$(printf '%s' "$input" | jq -r '.stop_hook_active // false')" = "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0

# lint / 型チェックの結果に影響するファイルに未コミットの変更がなければスキップ
if ! git status --porcelain --untracked-files=all |
  grep -qE '\.(ts|tsx)$|(^|/)(package\.json|tsconfig[^/]*\.json|\.oxlintrc\.json)$'; then
  exit 0
fi

# mise 管理の node / npm を使えるようにする
if ! command -v npm >/dev/null 2>&1 && [ -d "$HOME/.local/share/mise/shims" ]; then
  export PATH="$HOME/.local/share/mise/shims:$PATH"
fi

if ! output=$(npm run --silent lint 2>&1 && npm run --silent typecheck 2>&1); then
  {
    echo "lint / typecheck が失敗しました。修正してください:"
    echo "$output"
  } >&2
  exit 2
fi

exit 0

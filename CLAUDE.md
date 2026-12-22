# このリポジトリについて

- 仕様書は `docs/spec.md`。仕様書からの開発は、build-app スキルの手順で進める
- 検証は `python3 .claude/hooks/gate.py check`。実行されるコマンドは `scripts/checks.txt` にある
- GitHubの操作は `python3 scripts/issue.py`。クラウドセッションでは `gh issue` と `gh pr` が使えない
- 課題、コミットメッセージ、PR、コード内のコメントは日本語で書く

# 実装の決まり

<!-- 命名規則や使ってよいライブラリなど、仕様書に書いていない決まりがあれば、ここに書く -->

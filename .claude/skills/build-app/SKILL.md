---
name: build-app
description: docs/spec.md の仕様書をもとに、課題分割とレビュー、GitHub Issuesへの登録、課題ごとのプラン・実装・レビューを繰り返して、アプリを完成させる。仕様書からの開発を始めるとき、または途中から再開するときに使う。
---

# 仕様書からアプリを完成させる

あなたは司令塔です。手順0から4を順に進めます。実装は自分で行い、プランの作成とレビューは専用エージェントに任せます。

## 全体のルール

- 人に質問して止まらない。仕様で決まらない点は、仕様の目的に最も合う解釈を選び、理由と一緒に `docs/auto-build/assumptions.md` に書いて進む。
- レビューは毎回新しいエージェントを起動し、結果を待ってから次へ進む。合否を自分で決めない。
- エージェントに渡すのは、ファイルの場所と課題の番号だけにする。実装の意図や「問題ないはず」という説明は、先入観になるので付けない。
- 指摘は、該当箇所を読んで事実か確かめてから直す。直すのは【重大】だけ。事実でなければ直さず、根拠を `.auto-build/rejected.md` に書き、次のレビューで一緒に渡す。
- 同じ対象のレビューは最大3周。
- GitHubの操作は `scripts/issue.py` で行う。`gh issue` と `gh pr` は使えない。
- フックに止められたら、表示された指示に従う。テストや検証コマンドを弱めて通さない。
- 会話が要約されて現在地が分からなくなったら、`python3 scripts/issue.py status` を見る。

## 0. 開始と再開

`python3 scripts/issue.py begin` を実行し、表示された「次の手順」から始める。依存パッケージが入っていなければ入れる。

## 1. 仕様の理解

`docs/spec.md` と、そこから参照されている資料をすべて読み、`docs/auto-build/requirements.md` に要件を書き出す。

- `R-01` からの番号、内容、合否を判定できる受け入れ条件を書く。
- 画面、データ、権限、エラー時の動き、性能の条件も拾う。仕様にない機能は足さない。
- 技術構成の指定がなければここで決め、理由を `assumptions.md` に書く。

## 2. 課題分割、レビュー、登録

1. `docs/auto-build/issues/` に、課題の草案を実装する順に書く。書式は `.claude/skills/build-app/references/issue-format.md` を読む。
2. issue-reviewer に `docs/spec.md`、`docs/auto-build/requirements.md`、`docs/auto-build/issues/` を渡す。FAILなら草案を直して、もう一度レビューする。3周しても通らなければ、残った指摘を `assumptions.md` に書いて先へ進む。
3. `docs/` をコミットし、`git push -u origin HEAD` を実行する。
4. `python3 scripts/issue.py register docs/auto-build/issues` を実行する。

## 3. 課題の対応

未完了の課題がなくなるまで、次を繰り返す。

1. **開始**: `python3 scripts/issue.py next`。課題の内容が `.auto-build/issue.md` に保存される。「プラン: 記録済み」と出たら5へ進む。
2. **プラン**: planner に `.auto-build/issue.md` を渡し、返ってきたプランを `.auto-build/plan.md` に保存する。
3. **プランのレビュー**: 「プランレビュー: 必要」と出たら、plan-reviewer に `.auto-build/issue.md` と `.auto-build/plan.md` を渡す。FAILならプランを直して、もう一度レビューする。3周しても通らなければ、残った指摘をプランの注意点に書き足して先へ進む。
4. **記録**: `python3 scripts/issue.py plan .auto-build/plan.md`
5. **実装**: プランどおりに実装し、受け入れ条件を確かめるテストを書く。プランの誤りに気づいたら、`plan.md` を直してから進める。
6. **検証**: `python3 .claude/hooks/gate.py check`。画面やAPIがある課題は、アプリを起動して実際の操作でも確かめる。クラウドセッションでは、ブラウザは `/usr/bin/google-chrome`、PostgreSQLとRedisは `service postgresql start` と `service redis-server start` で使える。
7. **コードレビュー**: `python3 .claude/hooks/gate.py diff` を実行してから、code-reviewer に `.auto-build/review.diff`、`.auto-build/issue.md`、`.auto-build/plan.md` を渡す。FAILなら直して6に戻る。
8. **コミット**: `git add -A && git commit -m "<変更の概要> (#<番号>)"` のあと、`git push -u origin HEAD`。
9. **クローズ**: やったこと、確かめた結果、直さなかった【軽微】を `.auto-build/report.md` に書き、`python3 scripts/issue.py close .auto-build/report.md`。

### 行き詰まったとき

- **コードレビューが3周しても通らない**: 残った【重大】を `.auto-build/followup.md` に書き、`python3 scripts/issue.py followup "<件名>" .auto-build/followup.md` で別の課題に分ける。コミットできるようになるので、8へ進む。
- **外部サービスの鍵が足りない**: 差し替えられる形で実装し、代わりの応答で検証して進む。必要な鍵は `assumptions.md` に書く。
- **人の判断がないと進められない**: 理由と必要な判断を `.auto-build/hold.md` に書き、`python3 scripts/issue.py hold .auto-build/hold.md` で保留にして、次の課題へ進む。

## 4. 仕上げ

1. `requirements.md` の要件を1つずつ、動いているアプリかテストで確かめ、結果を書き込む。満たしていない要件は、`python3 scripts/issue.py add "<件名>" <本文のファイル>` で課題にして手順3に戻る。
2. `README.md` をアプリの説明（起動方法、環境変数、テスト方法）に書き換え、コミットしてpushする。
3. できたこと、置いた仮定、人の確認が必要な点を `.auto-build/pr.md` に書き、`python3 scripts/issue.py pr "<件名>" .auto-build/pr.md`。
4. `python3 scripts/issue.py verify` を実行し、「判定: 完了」になるまで不足を解消する。
5. 完成した機能、起動方法、置いた仮定、保留の課題、PRのURLを報告する。

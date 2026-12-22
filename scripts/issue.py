#!/usr/bin/env python3
"""GitHub Issues とPRを操作する。

クラウドセッションでは gh issue と gh pr が使えないため、REST API（gh api）だけを使う。

  begin                        作業ブランチに切り替え、状況と次の手順を表示する
  status                       状況と次の手順を表示する
  register <フォルダ>          課題の草案を番号順に登録する（登録済みの件名は飛ばす）
  next                         次の課題を開始し、.auto-build/issue.md に保存する
  plan <ファイル>              プランを課題に記録する
  close <ファイル>             報告を書き込んで、課題を閉じる
  followup <件名> <ファイル>   残った指摘を別の課題に分ける
  hold <ファイル>              理由を書き込んで、課題を保留にする
  add <件名> <ファイル> [high] 課題を追加する（high は影響の大きい課題）
  pr <件名> <ファイル>         PRを作成する（作成済みなら更新する）
  verify                       完了条件をすべて確認する
"""
import json
import re
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".claude" / "hooks"))
import gate  # noqa: E402

SPEC = ROOT / "docs" / "spec.md"
ISSUE = gate.WORK / "issue.md"
BRANCH = gate.CONFIG["work_branch"]
LABEL = gate.CONFIG["label"]
HIGH, HOLD, FOLLOWUP = "impact:high", "needs-human", "follow-up"
LABELS = {
    LABEL: ("1d76db", "自律開発の課題"),
    HIGH: ("d93f0b", "影響の大きい課題"),
    HOLD: ("b60205", "人の確認が必要なため保留"),
    FOLLOWUP: ("fbca04", "レビューで残った指摘"),
}
PLAN_MARK = "<!-- auto-build:plan -->"
HOLD_MARK = "<!-- auto-build:hold -->"
MAX_BODY = 60000


class Failure(Exception):
    """操作を続けられない。"""


# ---- GitHub API --------------------------------------------------------

def api(method, path, body=None):
    command = ["gh", "api", "-X", method, path]
    if body is not None:
        command += ["--input", "-"]
    result = subprocess.run(command, input=None if body is None else json.dumps(body), cwd=ROOT,
                            capture_output=True, text=True, encoding="utf-8", errors="replace")
    if result.returncode:
        detail = " ".join(f"{result.stderr} {result.stdout}".split())[:600]
        raise Failure(f"GitHub APIの呼び出しに失敗しました（{method} {path}）: {detail}")
    return json.loads(result.stdout) if result.stdout.strip() else None


def repo():
    """origin のURLから「所有者/リポジトリ」を取り出す。"""
    url = gate.git("remote", "get-url", "origin").strip()
    match = re.search(r"([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", url)
    if not match:
        raise Failure(f"origin のURLからリポジトリ名を読み取れません: {url}")
    return f"repos/{match[1]}/{match[2]}"


def labels_of(issue):
    return {label["name"] for label in issue["labels"]}


def all_issues():
    found, page = [], 1
    while True:
        batch = api("GET", f"{repo()}/issues?labels={LABEL}&state=all&per_page=100&page={page}")
        found += [issue for issue in batch if "pull_request" not in issue]
        if len(batch) < 100:
            return sorted(found, key=lambda issue: issue["number"])
        page += 1


def waiting(issues):
    return [i for i in issues if i["state"] == "open" and HOLD not in labels_of(i)]


def on_hold(issues):
    return [i for i in issues if i["state"] == "open" and HOLD in labels_of(i)]


def ensure_labels():
    existing = {label["name"] for label in api("GET", f"{repo()}/labels?per_page=100")}
    for name, (color, description) in LABELS.items():
        if name in existing:
            continue
        try:
            api("POST", f"{repo()}/labels", {"name": name, "color": color, "description": description})
        except Failure as error:
            if "already_exists" not in str(error):
                raise


def create_issue(title, body, labels):
    return api("POST", f"{repo()}/issues", {"title": title, "body": body[:MAX_BODY], "labels": sorted(labels)})


def comment(number, body):
    api("POST", f"{repo()}/issues/{number}/comments", {"body": body[:MAX_BODY]})


def find_pr():
    """作業ブランチのPR。開いているもの、なければ最新のコミットまでマージ済みのものを返す。"""
    owner = repo().split("/")[1]
    pulls = api("GET", f"{repo()}/pulls?head={owner}:{BRANCH}&state=all&per_page=100")
    merged = [p for p in pulls if p["merged_at"] and p["head"]["sha"] == gate.head()]
    return next((p for p in pulls if p["state"] == "open"), None) or next(iter(merged), None)


# ---- 共通の確認 ---------------------------------------------------------

def read(path):
    file = Path(path)
    if not file.is_file() or not file.read_text(encoding="utf-8").strip():
        raise Failure(f"{path} がないか、内容が空です。")
    return file.read_text(encoding="utf-8").strip()


def is_dirty():
    return bool(gate.git("status", "--porcelain").strip())


def is_pushed():
    remote = gate.git("ls-remote", "origin", f"refs/heads/{BRANCH}").split()
    return bool(remote) and remote[0] == gate.head()


def started():
    state = gate.load_state()
    if not state.get("issue"):
        raise Failure("開始している課題がありません。python3 scripts/issue.py next を実行してください。")
    return state


def finish(state):
    """作業中の課題の情報だけを消す。"""
    gate.save_state({key: state[key] for key in ("checked",) if key in state})


# ---- コマンド -----------------------------------------------------------

def begin():
    if not api("GET", repo())["has_issues"]:
        raise Failure("このリポジトリはIssuesが無効です。GitHubの Settings > General > Features で有効にしてください。")
    remote = gate.git("ls-remote", "origin", f"refs/heads/{BRANCH}").strip()
    local = gate.git("branch", "--list", BRANCH).strip()
    if remote:
        gate.git("fetch", "origin", f"refs/heads/{BRANCH}")
    if gate.current_branch() != BRANCH:
        if (remote or local) and is_dirty():
            raise Failure(f"未コミットの変更があるため、{BRANCH} ブランチに切り替えられません。変更を確認してください。")
        if local:
            gate.git("switch", BRANCH)
        else:
            gate.git("switch", "--no-track", "-c", BRANCH, *(["FETCH_HEAD"] if remote else []))
    if remote and not is_dirty():  # 別のセッションで進んだ分を取り込む
        gate.git("merge", "--ff-only", "FETCH_HEAD")
    spec = SPEC.read_text(encoding="utf-8") if SPEC.exists() else ""
    if not re.sub(r"<!--.*?-->|^#[^\n]*", "", spec, flags=re.S | re.M).strip():  # 見出しだけなら未記入とみなす
        raise Failure("docs/spec.md に仕様書がありません。仕様書の内容を書いてから、もう一度実行してください。")
    ensure_labels()
    status()


def status():
    issues, state = all_issues(), gate.load_state()
    todo, held = waiting(issues), on_hold(issues)
    done = [i for i in issues if i["state"] == "closed"]
    print(f"作業ブランチ: {gate.current_branch()}")
    print(f"課題: 全{len(issues)}件（クローズ {len(done)}、未完了 {len(todo)}、保留 {len(held)}）")
    for issue in todo:
        print(f"  #{issue['number']} {issue['title']}")
    for issue in held:
        print(f"  #{issue['number']} {issue['title']}（保留）")
    titles = {i["title"] for i in issues}
    drafts = [draft_title(file) for file in sorted(gate.DRAFTS.glob("*.md"))]
    missing = [title for title in drafts if title not in titles]
    if state.get("issue"):
        review = gate.review_of(state, "code-reviewer")
        print(f"作業中: #{state['issue']}（プラン {'記録済み' if state.get('plan') else '未記録'}、"
              f"コードレビュー {review.get('verdict', '未実施')}、差し戻し {review.get('fails', 0)}回）")

    if issues and missing:
        print(f"次の手順: 2の続き（未登録の草案が{len(missing)}件。register を実行する）")
    elif todo:
        print("次の手順: 3（next で課題を開始する）")
    elif issues:
        print("次の手順: 4（仕上げ）")
    elif drafts:
        print("次の手順: 2（課題の草案をレビューして登録する）")
    else:
        print("次の手順: 1（仕様の理解）")


def draft_title(file):
    match = re.search(r"^title:[ \t]*(.*?)[ \t]*$", file.read_text(encoding="utf-8"), re.M)
    return match[1] if match else file.name


def parse_draft(file):
    """草案の先頭にある「---」で囲まれた項目と、本文を取り出す。"""
    match = re.match(r"---\n(.*?)\n---\n(.*)", file.read_text(encoding="utf-8"), re.S)
    items = dict(re.findall(r"^(\w+):[ \t]*(.*?)[ \t]*$", match[1], re.M)) if match else {}
    if not items.get("title") or items.get("impact") not in ("high", "normal") or not match[2].strip():
        raise Failure(f"{file.name} の書式が違います。title、impact（high か normal）、本文が必要です。")
    return items, match[2].strip()


def register(folder):
    files = sorted(Path(folder).glob("*.md"))
    drafts = [parse_draft(file) for file in files]
    titles = [items["title"] for items, _ in drafts]
    if not drafts:
        raise Failure(f"{folder} に課題の草案がありません。")
    if len(set(titles)) != len(titles):
        raise Failure("件名が重複している草案があります。件名は1件ずつ変えてください。")

    registered = {issue["title"]: issue["number"] for issue in all_issues()}
    state = gate.load_state()
    if not set(titles) & set(registered) and not gate.rounds_used_up(state, "issue-reviewer"):
        review = gate.review_of(state, "issue-reviewer")
        if review.get("verdict") != "PASS":
            raise Failure("課題の草案がレビューに合格していません。issue-reviewer でレビューしてください。")
        if review.get("target") != gate.digest(folder):
            raise Failure("レビューの合格後に草案が変わっています。issue-reviewer でもう一度レビューしてください。")

    ensure_labels()
    for (items, body), title in zip(drafts, titles):
        if title in registered:
            print(f"登録済み #{registered[title]} {title}")
            continue
        body = f"{body}\n\n対応する要件: {items['requirements']}" if items.get("requirements") else body
        issue = create_issue(title, body, {LABEL, HIGH} if items["impact"] == "high" else {LABEL})
        print(f"登録 #{issue['number']} {title}")
        time.sleep(1)  # 短時間の大量作成はGitHubに制限されるため、間隔を空ける


def next_issue():
    todo = waiting(all_issues())
    if not todo:
        print("未完了の課題はありません。手順4（仕上げ）に進んでください。")
        return
    issue, state = todo[0], gate.load_state()
    number = issue["number"]
    if state.get("issue") != number:
        if is_dirty():
            raise Failure("前の作業の変更が残っています。コミットするか、不要なら取り除いてから課題を開始してください。")
        finish(state)
        for name in ("plan.md", "review.diff", "rejected.md", "report.md", "followup.md", "hold.md"):
            (gate.WORK / name).unlink(missing_ok=True)
        state = gate.load_state()
        state.update(issue=number, title=issue["title"], start=gate.head(),
                     high=HIGH in labels_of(issue), followup_of=FOLLOWUP in labels_of(issue))

    comments = api("GET", f"{repo()}/issues/{number}/comments?per_page=100")
    recorded = None
    for item in comments:
        if item["body"].startswith(PLAN_MARK):
            recorded = item["body"].partition("\n\n")[2]
        elif item["body"].startswith(HOLD_MARK):
            recorded = None  # 保留のあとは、人の回答を踏まえてプランを作り直す
    if recorded:
        gate.PLAN.write_text(recorded + "\n", encoding="utf-8")
        state["plan"] = True
    gate.save_state(state)

    text = f"# #{number} {issue['title']}\n\n{issue['body'] or ''}\n"
    for item in comments:
        if not item["body"].startswith(PLAN_MARK):
            text += f"\n## コメント（{item['user']['login']}）\n\n{item['body'].removeprefix(HOLD_MARK).strip()}\n"
    ISSUE.write_text(text, encoding="utf-8")
    print(text)
    print("----")
    print(f"残り: この課題を含めて{len(todo)}件")
    print(f"プラン: {'記録済み（.auto-build/plan.md に復元）' if state.get('plan') else '未作成'}")
    print(f"プランレビュー: {'必要' if gate.needs_plan_review(state) and not state.get('plan') else '不要'}")


def plan(path):
    state, text = started(), read(path)
    if gate.needs_plan_review(state) and not state.get("plan") and not gate.rounds_used_up(state, "plan-reviewer"):
        if gate.review_of(state, "plan-reviewer").get("verdict") != "PASS":
            raise Failure("プランのレビューに合格していません。plan-reviewer でレビューしてから記録してください。")
    comment(state["issue"], f"{PLAN_MARK}\n\n{text}")
    gate.PLAN.write_text(text + "\n", encoding="utf-8")
    state["plan"] = True
    gate.save_state(state)
    print(f"プランを #{state['issue']} に記録しました。")


def close(path):
    state, report = started(), read(path)
    if is_dirty():
        raise Failure("未コミットの変更があります。コミットしてから閉じてください。")
    if gate.head() == state["start"]:
        raise Failure("この課題のコミットがありません。")
    if not is_pushed():
        raise Failure(f"コミットがpushされていません。git push -u origin {BRANCH} を実行してください。")
    comment(state["issue"], f"{report}\n\nコミット: {gate.head()}")
    api("PATCH", f"{repo()}/issues/{state['issue']}", {"state": "closed", "state_reason": "completed"})
    finish(state)
    print(f"#{state['issue']} を閉じました。")
    status()


def followup(title, path):
    state, body = started(), read(path)
    if state.get("followup_of"):
        raise Failure("この課題自体が、分けた指摘の課題です。hold で保留にして、人の確認に回してください。")
    if not gate.rounds_used_up(state, "code-reviewer"):
        raise Failure("指摘を別の課題に分けられるのは、コードレビューの上限に達したときだけです。")
    if state.get("followup"):
        raise Failure(f"残った指摘は #{state['followup']} に登録済みです。")
    labels = {LABEL, FOLLOWUP} | ({HIGH} if state.get("high") else set())
    issue = create_issue(title, f"#{state['issue']} のコードレビューで残った指摘です。\n\n{body}", labels)
    state["followup"] = issue["number"]
    gate.save_state(state)
    print(f"残った指摘を #{issue['number']} に登録しました。#{state['issue']} はコミットできます。")


def hold(path):
    state, reason = started(), read(path)
    number = state["issue"]
    comment(number, f"{HOLD_MARK}\n\n人の確認が必要なため、保留にしました。\n\n{reason}")
    api("POST", f"{repo()}/issues/{number}/labels", {"labels": [HOLD]})
    if is_dirty():
        gate.git("stash", "push", "--include-untracked", "-m", f"保留 #{number}")
        print("書きかけの変更は git stash に退避しました（このセッションの中だけで有効です）。")
    finish(state)
    print(f"#{number} を保留にしました。")
    status()


def add(title, path, impact=""):
    if title in {issue["title"] for issue in all_issues()}:
        raise Failure("同じ件名の課題が登録済みです。")
    issue = create_issue(title, read(path), {LABEL, HIGH} if impact == "high" else {LABEL})
    print(f"登録 #{issue['number']} {title}")


def pull_request(title, path):
    body = read(path)[:MAX_BODY]
    if is_dirty() or not is_pushed():
        raise Failure("コミットまたはpushしていない変更があります。")
    existing = find_pr()
    if existing and existing["state"] == "open":
        result = api("PATCH", f"{repo()}/pulls/{existing['number']}", {"title": title, "body": body})
    else:
        base = api("GET", repo())["default_branch"]
        result = api("POST", f"{repo()}/pulls", {"title": title, "body": body, "head": BRANCH, "base": base})
    print(f"PR: {result['html_url']}")


def verify():
    issues, state = all_issues(), gate.load_state()
    todo, held = waiting(issues), on_hold(issues)
    checked, message = gate.run_checks(state)
    gate.save_state(state)
    pr = find_pr()
    results = [
        ("課題", bool(issues) and not todo, f"全{len(issues)}件、未完了 {len(todo)}件、保留 {len(held)}件"),
        ("検証", checked, message),
        ("push", not is_dirty() and is_pushed(), f"{BRANCH} の最新コミット {gate.head()[:7]}"),
        ("PR", bool(pr), pr["html_url"] if pr else "まだありません"),
    ]
    for name, ok, detail in results:
        print(f"[{'OK' if ok else '未達'}] {name}: {detail}")
    if not all(ok for _, ok, _ in results):
        print("判定: 未完了")
        sys.exit(1)
    print("判定: 完了" + (f"（保留の課題が{len(held)}件あります）" if held else ""))


COMMANDS = {
    "begin": begin, "status": status, "register": register, "next": next_issue, "plan": plan,
    "close": close, "followup": followup, "hold": hold, "add": add, "pr": pull_request, "verify": verify,
}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    name, args = (sys.argv[1:2] or [""])[0], sys.argv[2:]
    if name not in COMMANDS:
        print(__doc__)
        sys.exit(1)
    try:
        COMMANDS[name](*args)
    except TypeError as error:
        if "positional argument" not in str(error):
            raise
        print(f"引数の数が違います。\n{__doc__}", file=sys.stderr)
        sys.exit(1)
    except (Failure, RuntimeError) as reason:
        print(reason, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()

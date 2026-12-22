#!/usr/bin/env python3
"""品質ゲート: 検証とレビューを通っていないコードをコミットさせない。

Claudeや人が実行するもの
  gate.py check        scripts/checks.txt の検証コマンドを実行する
  gate.py diff         検証を通したうえで、レビュー用の差分を書き出す

.claude/settings.json のフックから呼ばれるもの
  gate.py hook-bash    git commit と git push の前に条件を確認する
  gate.py hook-review  レビューエージェントの判定を記録する
  gate.py hook-stop    検証に失敗したまま終わろうとしたら差し戻す
"""
import hashlib
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".auto-build"
STATE = WORK / "state.json"
PLAN = WORK / "plan.md"
CHECKS = ROOT / "scripts" / "checks.txt"
DRAFTS = ROOT / "docs" / "auto-build" / "issues"
CONFIG = json.loads((Path(__file__).parent / "config.json").read_text(encoding="utf-8"))

REVIEWERS = ("issue-reviewer", "plan-reviewer", "code-reviewer")
TEMPLATE_FILES = {"scripts/issue.py", "scripts/checks.txt"}
LOCK_FILES = {
    "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock",
    "composer.lock", "poetry.lock", "uv.lock", "Cargo.lock", "Gemfile.lock", "go.sum",
}
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
CHECK_TIMEOUT = 900  # 検証コマンド1つあたりの上限（秒）
MAX_STOP_BLOCKS = 5  # 検証の失敗を理由に、続けて差し戻す回数の上限


class Blocked(Exception):
    """条件を満たしていないため、先に進めない。"""


# ---- git と作業状態 ----------------------------------------------------

def git(*args, env=None):
    result = subprocess.run(
        ["git", *args], cwd=ROOT, env={**os.environ, **(env or {})},
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if result.returncode:
        raise RuntimeError(f"git {args[0]} に失敗しました: {result.stderr.strip()}")
    return result.stdout


def current_branch():
    result = subprocess.run(["git", "symbolic-ref", "--short", "-q", "HEAD"],
                            cwd=ROOT, capture_output=True, text=True)
    return result.stdout.strip()


def head():
    """最新コミット。まだコミットがなければ、空の状態を指す値を返す。"""
    result = subprocess.run(["git", "rev-parse", "-q", "--verify", "HEAD"],
                            cwd=ROOT, capture_output=True, text=True)
    return result.stdout.strip() or EMPTY_TREE


def snapshot():
    """未コミットの変更と新規ファイルも含む、作業フォルダ全体の内容を表す値。"""
    with tempfile.TemporaryDirectory() as folder:
        env = {"GIT_INDEX_FILE": os.path.join(folder, "index")}
        index = ROOT / git("rev-parse", "--git-path", "index").strip()
        if index.exists():
            shutil.copy(index, env["GIT_INDEX_FILE"])
        git("add", "-A", env=env)
        return git("write-tree", env=env).strip()


def changed_files(before, after):
    names = git("diff", "--name-only", "--no-renames", "-z", before, after)
    return [name for name in names.split("\0") if name]


def is_document(path):
    return path.startswith("docs/") or path.endswith(".md") or path in (".gitignore", ".gitattributes")


def only_documents(paths):
    return all(is_document(path) for path in paths)


def load_state():
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_state(state):
    WORK.mkdir(exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def digest(path):
    """ファイル、またはフォルダ内のMarkdownの内容を表す値。"""
    path = Path(path)
    files = sorted(path.glob("*.md")) if path.is_dir() else [path] if path.exists() else []
    if not files:
        return None
    value = hashlib.sha256()
    for file in files:
        value.update(file.name.encode() + b"\0" + file.read_bytes() + b"\0")
    return value.hexdigest()


# ---- 検証コマンド ------------------------------------------------------

def check_commands():
    lines = CHECKS.read_text(encoding="utf-8").splitlines() if CHECKS.exists() else []
    return [line.strip() for line in lines if line.strip() and not line.strip().startswith("#")]


def has_source(tree):
    files = git("ls-tree", "-r", "--name-only", "-z", tree).split("\0")
    return any(f and not is_document(f) and not f.startswith(".claude/") and f not in TEMPLATE_FILES
               for f in files)


def run_command(command, log):
    """コマンドを実行して終了コードを返す。時間切れなら、起動した子プロセスごと止める。"""
    process = subprocess.Popen(
        ["bash", "-c", command], cwd=ROOT, env={**os.environ, "CI": "true"},
        stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
    )
    try:
        return process.wait(timeout=CHECK_TIMEOUT)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        log.write(f"\n{CHECK_TIMEOUT}秒で終わらなかったため停止しました。\n".encode())
        return -1


def run_checks(state):
    """検証を実行し、(合格したか, 説明) を返す。合格済みの内容から変わっていなければ省略する。"""
    now = snapshot()
    if state.get("checked") and only_documents(changed_files(state["checked"], now)):
        return True, "合格（前回の合格からコードの変更なし）"

    commands = check_commands()
    if not commands:
        if not has_source(now):
            return True, "対象のコードはまだありません"
        return False, (
            "コードがあるのに、scripts/checks.txt に検証コマンドがありません。"
            "テスト、lint、型チェックのコマンドを1行に1つ書いてください。"
        )

    WORK.mkdir(exist_ok=True)
    log_path = WORK / "check.log"
    for command in commands:
        with open(log_path, "wb") as log:
            code = run_command(command, log)
        if code:
            tail = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-60:]
            state.pop("checked", None)
            return False, f"検証に失敗しました: {command}（全文は .auto-build/check.log）\n" + "\n".join(tail)

    state["checked"] = snapshot()
    return True, f"合格（{len(commands)}件: {'、'.join(commands)}）"


# ---- レビューの判定 ----------------------------------------------------

def review_of(state, reviewer):
    return state.get("reviews", {}).get(reviewer, {})


def rounds_used_up(state, reviewer):
    return review_of(state, reviewer).get("fails", 0) >= CONFIG["max_review_rounds"]


def needs_plan_review(state):
    return CONFIG["plan_review"] == "all" or (CONFIG["plan_review"] == "high" and state.get("high", False))


def write_diff():
    """この課題で変わった内容をすべて書き出し、レビュー対象として記録する。"""
    state = load_state()
    ok, message = run_checks(state)
    save_state(state)
    if not ok:
        raise Blocked(message + "\n\n検証に合格してから、もう一度実行してください。")

    base, now = state.get("start") or head(), snapshot()
    files = changed_files(base, now)
    if not files:
        raise Blocked("レビューする差分がありません。")
    locks = [f for f in files if os.path.basename(f) in LOCK_FILES]
    body = git("diff", base, now, "--", ".", *[f":(exclude,literal){f}" for f in locks])
    header = ["変更したファイル:", *[f"- {f}{'（自動生成のため差分は省略）' if f in locks else ''}" for f in files]]
    WORK.mkdir(exist_ok=True)
    (WORK / "review.diff").write_text("\n".join(header) + "\n\n" + body, encoding="utf-8")
    state["diff"] = now
    save_state(state)
    print(f"検証: {message}")
    print(f"レビュー用の差分: .auto-build/review.diff（{len(files)}ファイル、{len(body.splitlines())}行）")


def record_review(event):
    """レビューエージェントの報告から VERDICT を読み取って記録する。

    報告は SubagentHandback ツールの message か、最後のメッセージのどちらかで届く。
    """
    reviewer = event.get("agent_type", "")
    if reviewer not in REVIEWERS:
        return
    if event.get("hook_event_name") == "SubagentStop":
        report = event.get("last_assistant_message") or ""
    else:
        report = event.get("tool_input", {}).get("message") or ""
        report = report if isinstance(report, str) else json.dumps(report, ensure_ascii=False)
    verdicts = re.findall(r"^\W*VERDICT\W+(PASS|FAIL)\W*$", report, re.M)

    state = load_state()
    target = {
        "issue-reviewer": lambda: digest(DRAFTS),
        "plan-reviewer": lambda: digest(PLAN),
        "code-reviewer": lambda: state.get("diff"),
    }[reviewer]()
    review_id = f"{event.get('agent_id')}:{target}"
    recorded = state.get("last_review") == review_id

    if not verdicts:
        if recorded or event.get("stop_hook_active"):
            return
        raise Blocked("報告の最後の行に VERDICT: PASS か VERDICT: FAIL を書いて、報告全体を出し直してください。")
    if recorded:
        return
    review = state.setdefault("reviews", {}).setdefault(reviewer, {"fails": 0})
    review.update(verdict=verdicts[-1], target=target)
    if verdicts[-1] == "FAIL":
        review["fails"] += 1
    state["last_review"] = review_id
    save_state(state)


# ---- git commit と git push の確認 --------------------------------------

HEREDOC = re.compile(r"(<<-?\s*(['\"]?)(\w+)\2[^\n]*\n).*?^[ \t]*\3[ \t]*$", re.S | re.M)
PREFIXES = {"env", "command", "sudo", "time", "nohup", "exec", "then", "do", "else", "if", "while", "!", "{"}
OPTIONS_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace"}


def git_calls(command):
    """シェルのコマンドに含まれる git の呼び出しを [(サブコマンド, 引数), ...] で返す。"""
    command = HEREDOC.sub(r"\1", command)
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace, lexer.whitespace_split, lexer.commenters = " \t\r", True, ""
    try:
        tokens = list(lexer)
    except ValueError:  # 引用符の対応が取れないときは、文字列として探す
        found = re.findall(r"\bgit\b[^;&|\n]*?\s(commit|push)\b([^;&|\n]*)", command)
        return [(name, rest.split()) for name, rest in found]

    calls, words = [], []
    for token in [*tokens, ";"]:
        if token.strip(";&|()\n"):
            words.append(token)
            continue
        while words and (words[0] in PREFIXES or re.match(r"\w+=", words[0])):
            words.pop(0)
        if words and os.path.basename(words[0]) == "git":
            i = 1
            while i < len(words) and words[i].startswith("-"):
                i += 2 if words[i] in OPTIONS_WITH_VALUE else 1
            if i < len(words):
                calls.append((words[i], words[i + 1:]))
        words = []
    return calls


def check_push(args):
    result = subprocess.run(["git", "symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"],
                            cwd=ROOT, capture_output=True, text=True)
    protected = {"main", "master", result.stdout.strip().partition("/")[2]} - {CONFIG["work_branch"], ""}
    names = [a for a in args if not a.startswith("-")]
    targets = [ref.lstrip("+").split(":")[-1].removeprefix("refs/heads/") for ref in names[1:]] or ["HEAD"]
    targets = [current_branch() if target == "HEAD" else target for target in targets]
    if protected & set(targets) or {"--all", "--mirror", "--branches"} & set(args):
        raise Blocked(f"main への push は禁止しています。作業ブランチ {CONFIG['work_branch']} に push してください。")


def check_commit():
    state = load_state()
    if not state.get("issue") and current_branch() != CONFIG["work_branch"]:
        return
    if only_documents(changed_files(head(), snapshot())):
        return
    if not state.get("issue"):
        raise Blocked("課題を開始していません。python3 scripts/issue.py next で課題を開始してから実装してください。")
    if not state.get("plan"):
        raise Blocked("この課題のプランが記録されていません。python3 scripts/issue.py plan .auto-build/plan.md を実行してください。")

    ok, message = run_checks(state)
    save_state(state)
    if not ok:
        raise Blocked(message)

    review = review_of(state, "code-reviewer")
    if review.get("verdict") == "PASS" and review.get("target"):
        later = [f for f in changed_files(review["target"], snapshot()) if not is_document(f)]
        if not later:
            return
        raise Blocked(
            f"コードレビューの合格後に変更があります: {'、'.join(later[:10])}\n"
            "python3 .claude/hooks/gate.py diff を実行し、code-reviewer でもう一度レビューしてください。"
        )
    if rounds_used_up(state, "code-reviewer"):
        if state.get("followup"):
            return
        raise Blocked(
            "コードレビューの上限に達しましたが、【重大】の指摘が残っています。"
            "python3 scripts/issue.py followup で残りを別の課題に分けると、コミットできます。"
        )
    raise Blocked(
        "コードレビューに合格していません。"
        "python3 .claude/hooks/gate.py diff を実行し、code-reviewer でレビューしてください。"
    )


def check_bash(event):
    for name, args in git_calls(event.get("tool_input", {}).get("command", "")):
        if name == "push":
            check_push(args)
        elif name == "commit":
            check_commit()


# ---- 作業を終えるときの確認 ----------------------------------------------

def check_stop(event):
    state = load_state()
    if not state.get("issue") and current_branch() != CONFIG["work_branch"]:
        return
    if any(task.get("type") in ("subagent", "workflow") for task in event.get("background_tasks") or []):
        return  # エージェントの結果を待っているだけなので止めない
    ok, message = run_checks(state)
    blocks = 0 if ok else state.get("stop_blocks", 0) + 1
    state["stop_blocks"] = blocks if blocks <= MAX_STOP_BLOCKS else 0
    save_state(state)
    if ok:
        return
    if blocks > MAX_STOP_BLOCKS:
        print(json.dumps({"systemMessage": f"検証の失敗が{MAX_STOP_BLOCKS}回続いたため、差し戻しを打ち切りました。"},
                         ensure_ascii=False))
        return
    raise Blocked(message + "\n\n原因を直してください。")


def main():
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    name = sys.argv[1] if len(sys.argv) > 1 else ""
    hooks = {"hook-bash": check_bash, "hook-review": record_review, "hook-stop": check_stop}
    try:
        if name in hooks:
            hooks[name](json.load(sys.stdin))
        elif name == "check":
            state = load_state()
            ok, message = run_checks(state)
            save_state(state)
            if not ok:
                raise Blocked(message)
            print(f"検証: {message}")
        elif name == "diff":
            write_diff()
        else:
            print(__doc__)
            sys.exit(1)
    except Blocked as reason:
        print(reason, file=sys.stderr)
        sys.exit(2)  # フックでは、終了コード2が「止める」を意味する


if __name__ == "__main__":
    main()

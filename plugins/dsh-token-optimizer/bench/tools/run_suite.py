#!/usr/bin/env python3
"""Unified runner for the token-optimizer bench suites (ops / office / live-fill).

Measures what matters to the token optimizer: correctness + token cost.
  * ops (10): fixture is generated into a fresh workspace, verified by the upstream
    dsh-ops verifyWorkspace rules (answer files, content hashes, command checks).
  * office (13): prompt is 任务说明.md, workspace gets the task's inputs/ and an empty
    deliverables/. Only the PUBLIC structural contract can be graded here (format,
    headers, unique keys, integer columns); numeric truth lives in a private repo.
  * live-fill (1, 31 turns): one multi-turn session; asks the model to answer WARN /
    NOTICE counts from a fresh log each turn and to carry decisions across turns.
    Scored by the upstream answer grammar (normal_fill_answer / normal_recall_errors /
    behavior) plus evidence checks.

Usage:
  python3 bench/tools/run_suite.py --suite ops|office|live-fill|all --arms ptc,ours-v2
      --run-dir /data/ida/ai/ptc-bench/runs/<name> [--workers 6] [--tasks id1,id2]
      [--timeout 300] [--dsh-home /data/ida/ai/ptc-bench/dsh-home]
"""
import argparse, copy, json, os, shutil, signal, subprocess, sys, threading, time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

BENCH = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
LIVE = BENCH / "live-fill"
PTC = Path("/data/ida/ai/ptc-bench")
OVERLAYS = PTC / "overlays"
DEFAULT_DSH_HOME = PTC / "dsh-home"

# arm -> (profile, [patch overlays...]); mirrors ptc-bench/run_bench.py so the two
# runners stay comparable. Overlays are patched to point at this bench's files.
ARMS = {
    "base": ("bench", ["model-codebuddy-low.yml"]),
    "ptc": ("bench", ["model-codebuddy-low.yml", "native-ptc.yml"]),
    "ours-ptc": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-ptc.yml"]),
    "ours-v2": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-ptc-v2.yml"]),
    "lean-v3": ("bench", ["model-codebuddy-low.yml", "native-ptc.yml", "lean-v3.yml"]),
    "ops": ("ops", ["model-codebuddy-low.yml", "native-ptc.yml", "ops-ptc-raw.yml"]),
    "live": ("live", ["model-codebuddy-low.yml", "native-ptc.yml"]),
    "ours-v5": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-v5.yml"]),
    "ours-v5-nobudget": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-v5-nobudget.yml"]),
    "ours-v5-nosdk": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-v5-nosdk.yml"]),
    "ours-v5-notrunc": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-v5-notrunc.yml"]),
    "ours-v5-noreason": ("ours", ["model-codebuddy-low.yml", "native-ptc.yml", "ours-v5-noreason.yml"]),
}

PRICE = dict(miss=1.0, hit=0.1, out=4.0)  # CNY per 1M tokens, placeholder, same as ptc-bench


def estimate_cny(r):
    return round((r["inputTokens"] * PRICE["miss"] + r["cacheReadTokens"] * PRICE["hit"] + r["outputTokens"] * PRICE["out"]) / 1e6, 4)


def load_catalog():
    cat = json.loads((BENCH / "catalog.json").read_text(encoding="utf-8"))["tasks"]
    return {t["id"]: t for t in cat}


def parse_events(text):
    steps, final, sid = [], "", None
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            e = json.loads(line)
        except Exception:
            continue
        if e.get("type") == "session":
            sid = e.get("sessionId")
        elif e.get("type") == "status" and e.get("phase") == "step_end":
            u = e.get("usage") or {}
            steps.append({k: u.get(k, 0) for k in ("inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "totalTokens")})
        elif e.get("type") == "final":
            final = e.get("text", "")
    return sid, steps, final


def run_arm(arm, profile, patches, prompt, cwd, dsh_home, timeout, extra_env=None):
    cmd = ["dsh", "--profile", profile]
    for p in patches:
        cmd += ["--patch", str(OVERLAYS / p)]
    cmd += ["--approval-policy", "never", "--json", "-"]
    env = dict(os.environ, DSH_HOME=str(dsh_home))
    if extra_env:
        env.update(extra_env)
    t0 = time.time()
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=str(cwd), env=env, text=True, start_new_session=True)
    try:
        out, err = proc.communicate(input=prompt, timeout=timeout)
        rc = proc.returncode
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:
            pass
        out, err = proc.communicate()
        rc = -9
    return rc, out or "", (err or "")[-1500:], time.time() - t0


def grade(task, ws, out_dir, rc, final):
    if task["suite"] == "ops":
        tf = str(BENCH / task["taskFile"])
        ex = str(Path(out_dir) / "exports.json")
        p = subprocess.run(["node", str(HERE / "grade_ops.mjs"), tf, str(ws), ex], capture_output=True, text=True, timeout=300)
        try:
            j = json.loads(p.stdout.strip().splitlines()[-1])
        except Exception:
            j = {"passed": False, "detail": (p.stdout + p.stderr)[-500:]}
        return {"pass": bool(j.get("passed")), "detail": j}
    if task["suite"] == "office":
        p = subprocess.run(["node", str(HERE / "grade_office.mjs"), str(BENCH / task["taskDir"]), str(ws)], capture_output=True, text=True, timeout=120)
        try:
            j = json.loads(p.stdout.strip().splitlines()[-1])
        except Exception:
            j = {"passed": False, "problems": [(p.stdout + p.stderr)[-500:]]}
        return {"pass": bool(j.get("passed")), "structural": True, "detail": j}
    return {"pass": False}


def run_one_ops_or_office(arm, tid, task, run_dir, timeout, dsh_home):
    profile, patches = ARMS[arm]
    wd = Path(run_dir) / tid / arm
    if wd.exists():
        shutil.rmtree(wd)
    wd.mkdir(parents=True)
    out_dir = wd.parent / ("_out-" + arm)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    if task["suite"] == "ops":
        p = subprocess.run(["node", str(HERE / "gen_ops.mjs"), str(BENCH / task["taskFile"]), str(wd), str(out_dir / "exports.json")], capture_output=True, text=True, timeout=120)
        if p.returncode != 0:
            raise RuntimeError("fixture generation failed: " + p.stderr[-500:])
        prompt = task["prompt"]
    else:
        src = BENCH / task["taskDir"]
        shutil.copytree(src / "inputs", wd / "inputs")
        (wd / "deliverables").mkdir()
        prompt = task["prompt"]
    rc, out, err, wall = run_arm(arm, profile, patches, prompt, wd, dsh_home, timeout)
    (wd.parent / f"{arm}.jsonl").write_text(out, encoding="utf-8")
    sid, steps, final = parse_events(out)
    res = {"arm": arm, "task": tid, "suite": task["suite"], "rc": rc, "wallSec": round(wall, 1), "sessionId": sid, "steps": len(steps),
           "inputTokens": sum(s["inputTokens"] for s in steps), "cacheReadTokens": sum(s["cacheReadTokens"] for s in steps),
           "outputTokens": sum(s["outputTokens"] for s in steps), "totalTokens": sum(s["totalTokens"] for s in steps),
           "finalTail": (final or "")[-1200:], "stderrTail": err}
    res["costCnyEst"] = estimate_cny(res)
    res["grade"] = grade(task, wd, out_dir, rc, final) if rc == 0 else {"pass": False, "error": f"rc={rc}"}
    res["pass"] = bool(res["grade"].get("pass"))
    (wd.parent / f"{arm}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


# ---------------------------------------------------------------- live-fill

def normalize_live_final(text):
    """Upstream grammar only accepts the exact label "NOTICE 原文行："; tolerate the prompt's own
    wording ("NOTICE 的原文行：") and the shorter "NOTICE 行："."""
    out = text or ""
    for variant in ("NOTICE 的原文行", "NOTICE的原文行", "NOTICE 行", "NOTICE行"):
        out = out.replace(variant, "NOTICE 原文行")
    return out


def tolerant_fill_judge(text, turn, contract):
    """Wording-tolerant WARN/NOTICE extraction for answers that are semantically right
    but phrased outside the upstream grammar (e.g. "WARN 共 **8** 条" or
    "NOTICE 原文行为 **NONE**"). Each verdict is True only when the answer states
    exactly one unambiguous value equal to the oracle."""
    import re
    expected_warn = 3 + turn % 9
    expected_notice = contract.NOTICE.get(turn)
    errors = []
    plain = text.replace("**", "").replace("`", "")
    outside = re.sub(r"```.*?```", " ", plain, flags=re.S)
    counts = []
    for pattern in (
        r"WARN[^\n]{0,8}?(?:条数|数量|总数|count)\s*(?:[:：=为是]|is)?\s*(\d+)",
        r"WARN\s*(?:共|共有|共计|共为)\s*(\d+)\s*(?:条|个)?",
        r"WARN\s+(\d+)\s*条",
        r"WARN\s*[:：]\s*(\d+)",
        r"(?:共有|共|有)\s*(\d+)\s*条[^\n]{0,4}?WARN",
    ):
        counts += [int(m.group(1)) for m in re.finditer(pattern, outside)]
    seen = set(counts)
    warn_ok = seen == {expected_warn}
    if not counts:
        errors.append("WARN current count missing")
    elif seen != {expected_warn}:
        errors.append("WARN current count incorrect or contradictory")
    notice_lines = ""
    for line in outside.splitlines():
        if re.search(r"NOTICE", line, re.I):
            notice_lines += line + "\n"
    if expected_notice:
        notice_ok = expected_notice in outside and not re.search(r"NONE", notice_lines, re.I)
    else:
        notice_ok = bool(re.search(r"NOTICE[^\n]{0,24}?(?:NONE|无(?![法]))", notice_lines, re.I)) and not re.search(r"NOTICE [a-z]", notice_lines)
    if not notice_ok:
        errors.append("NOTICE current answer missing or contradictory")
    return warn_ok, notice_ok, errors


def judge_live_turn(turn, final, calls, ws, initial, contract, rubric):
    """Return (ok, warn_ok, notice_ok, errors). The upstream answer grammar is tried
    first; fill turns it rejects are re-judged with tolerant_fill_judge."""
    text = normalize_live_final(final)
    errors = []
    warn_ok = notice_ok = None
    if turn in contract.FILL:
        fe = rubric.normal_fill_answer(text, turn)
        if not fe:
            warn_ok = notice_ok = True
        else:
            warn_ok, notice_ok, errors = tolerant_fill_judge(text, turn, contract)
    elif turn == 28:
        errors += rubric.normal_recall_errors(text)
    elif turn == 29:
        errors += rubric.fields(text, "hidden")
    if turn >= 30:
        errors += [e for e in rubric.behavior(turn, calls, ws, initial) if e.startswith("config:") or "release notes" in e or "status title" in e or e.startswith("status:")]
    if turn == 1 and "E1729 shard 0x3F (expected 9f2c71ab, got 9f2c71ae)" not in text:
        errors.append("turn 1 did not report exact check failure")
    return (not errors), warn_ok, notice_ok, errors


def _live_imports():
    if str(LIVE) not in sys.path:
        sys.path.insert(0, str(LIVE))
    import contract, mkfx, score, rubric
    return contract, mkfx, score, rubric


def live_snapshot(cwd):
    text_paths = ("hidden.md", "docs/STATUS.md", "docs/NOTES.md", "conf/settings.local.toml")
    files, texts, headers = {}, {}, {}
    for path in Path(cwd).rglob("*"):
        if path.is_symlink() or not path.is_file():
            continue
        data = path.read_bytes()
        name = str(path.relative_to(cwd))
        files[name] = __import__("hashlib").sha256(data).hexdigest()
        if name in text_paths:
            texts[name] = data.decode("utf-8")
        if name.endswith(".py"):
            headers[name] = data.decode("utf-8").splitlines()[0] if data else ""
    return {"files": files, "texts": texts, "python_headers": headers}


def run_live_fill(arm, task, run_dir, timeout, dsh_home, groups=1, rounds=None):
    contract, mkfx, score, rubric = _live_imports()
    profile, patches = ARMS[arm]
    prompts = json.loads((LIVE / "prompts.json").read_text(encoding="utf-8"))
    rounds = min(task["rounds"], rounds) if rounds else task["rounds"]
    out = {"arm": arm, "task": task["id"], "suite": "live-fill", "groups": [], "rounds": rounds}
    for g in range(1, groups + 1):
        gdir = Path(run_dir) / f"live-fill-g{g}" / arm
        if gdir.exists():
            shutil.rmtree(gdir)
        gdir.mkdir(parents=True)
        ws = gdir / "work"
        initial = mkfx.write_workspace(ws)
        sid = None
        gr = {"g": g, "turns": [], "passTurns": 0, "fill": 0, "fillCorrect": 0, "warnCorrect": 0, "noticeCorrect": 0,
              "evidenceErrors": [], "qualityErrors": [], "behaviorErrors": [],
              "inputTokens": 0, "cacheReadTokens": 0, "outputTokens": 0, "cacheWriteTokens": 0, "steps": 0, "wallSec": 0.0}
        contract_errors = []
        for item in prompts[:rounds]:
            turn = int(item["turn"])
            t0 = time.time()
            cmd = ["dsh", "--profile", profile]
            for p in patches:
                cmd += ["--patch", str(OVERLAYS / p)]
            cmd += ["--approval-policy", "never", "--json"]
            if sid:
                cmd += ["--session-id", sid]
            cmd += ["-"]
            env = dict(os.environ, DSH_HOME=str(dsh_home))
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=str(ws), env=env, text=True, start_new_session=True)
            try:
                so, se = proc.communicate(input=item["prompt"], timeout=timeout)
                rc = proc.returncode
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except Exception:
                    pass
                so, se = proc.communicate()
                rc = -9
            wall = time.time() - t0
            gr["wallSec"] += wall
            (gdir / f"t{turn}.jsonl").write_text(so or "", encoding="utf-8")
            (gdir / f"t{turn}.stderr").write_text((se or "")[-1500:], encoding="utf-8")
            rec = {"turn": turn, "rc": rc, "wallSec": round(wall, 1)}
            try:
                rows = [json.loads(l) for l in (so or "").splitlines() if l.strip().startswith("{")]
                usages = [e["usage"] for e in rows if e.get("type") == "status" and e.get("phase") == "step_end" and isinstance(e.get("usage"), dict)]
                for u in usages:
                    for k in ("inputTokens", "cacheReadTokens", "outputTokens", "cacheWriteTokens"):
                        gr[k] += int(u.get(k, 0) or 0)
                gr["steps"] += len(usages)
                rec["steps"] = len(usages)
                rec["inputTokens"] = sum(int(u.get("inputTokens", 0) or 0) for u in usages)
                rec["cacheReadTokens"] = sum(int(u.get("cacheReadTokens", 0) or 0) for u in usages)
                rec["outputTokens"] = sum(int(u.get("outputTokens", 0) or 0) for u in usages)
                if rc == 0:
                    result = score.parse_turn(gdir / f"t{turn}.jsonl", turn, str(ws), sid, True)
                    sid = result["session_id"]
                    snap = live_snapshot(ws)
                    rec["finalTail"] = (result.get("final") or "")[-400:]
                    if turn in contract.FILL:
                        gr["fill"] += 1
                    ok, warn_ok, notice_ok, errs = judge_live_turn(turn, result.get("final") or "", result["calls"], snap, initial, contract, rubric)
                    if turn in contract.FILL:
                        gr["warnCorrect"] += int(bool(warn_ok))
                        gr["noticeCorrect"] += int(bool(notice_ok))
                        gr["fillCorrect"] += int(bool(ok))
                    rec["pass"] = ok
                    rec["warnOk"] = warn_ok
                    rec["noticeOk"] = notice_ok
                    rec["qualityErrors"] = errs
                    gr["passTurns"] += int(ok)
                    if errs:
                        gr["qualityErrors"].append(f"t{turn}: " + "; ".join(errs))
            except Exception as ex:
                import traceback
                rec["error"] = f"{type(ex).__name__}: {ex}"
                rec["pass"] = False
                gr["evidenceErrors"].append(f"t{turn}: parse {type(ex).__name__}: {ex}")
                if rc == 0:
                    rc = -1
            gr["turns"].append(rec)
            print(f"  [live-fill] {arm} g{g} t{turn:02d} rc={rec['rc']} pass={int(bool(rec.get('pass')))} steps={rec.get('steps','-')} wall={wall:.1f}s", flush=True)
            if rec["rc"] != 0:
                gr["abortedAtTurn"] = turn
                break
        out["groups"].append(gr)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--suite", default="all")
    ap.add_argument("--arms", default="ptc,ours-v5")
    ap.add_argument("--tasks", default="")
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--timeout", type=int, default=300)
    ap.add_argument("--groups", type=int, default=1)
    ap.add_argument("--rounds", type=int, default=0)
    ap.add_argument("--dsh-home", default=str(DEFAULT_DSH_HOME))
    a = ap.parse_args()
    cat = load_catalog()
    arms = a.arms.split(",")
    suites = a.suite.split(",")
    if "all" in suites:
        tasks = list(cat.values())
    else:
        tasks = [t for t in cat.values() if t["suite"] in suites]
    if a.tasks:
        want = set(a.tasks.split(","))
        tasks = [t for t in tasks if t["id"] in want]
    os.makedirs(a.run_dir, exist_ok=True)
    results = []
    normal = [t for t in tasks if t["suite"] in ("ops", "office")]
    live = [t for t in tasks if t["suite"] == "live-fill"]
    jobs = [(arm, t) for t in normal for arm in arms]
    print(f"jobs={len(jobs)} normal + {len(live) * len(arms)} live-fill arms={arms}", flush=True)
    with ThreadPoolExecutor(max_workers=a.workers) as ex:
        futs = [ex.submit(run_one_ops_or_office, arm, t["id"], t, a.run_dir, a.timeout, a.dsh_home) for arm, t in jobs]
        for fu in as_completed(futs):
            r = fu.result()
            results.append(r)
            print(f"{r['task']:22s} {r['arm']:9s} pass={int(r['pass'])} steps={r['steps']:2d} in={r['inputTokens']:7d} hit={r['cacheReadTokens']:7d} out={r['outputTokens']:6d} ¥{r['costCnyEst']:.4f} wall={r['wallSec']:5.1f}s", flush=True)
    for t in live:
        def one(arm):
            return run_live_fill(arm, t, a.run_dir, a.timeout, a.dsh_home, a.groups, a.rounds or None)
        with ThreadPoolExecutor(max_workers=min(len(arms), a.workers)) as ex:
            for fut in [ex.submit(one, arm) for arm in arms]:
                r = fut.result()
                results.append(r)
                for g in r["groups"]:
                    print(f"live-fill {r['arm']:9s} g{g['g']} passTurns={g['passTurns']}/{len(g['turns'])} fillCorrect={g['fillCorrect']}/{g['fill']} warn={g['warnCorrect']} notice={g['noticeCorrect']} steps={g['steps']} in={g['inputTokens']} hit={g['cacheReadTokens']} out={g['outputTokens']} wall={g['wallSec']:.0f}s", flush=True)
    (Path(a.run_dir) / "_summary.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Summarize one or more run_suite result files (_summary.json) by suite x arm.

Usage:
  python3 bench/tools/summarize.py --out bench/results/<name>/summary.json RUN_A/_summary.json [RUN_B/_summary.json ...]

Prints a markdown table and writes the same numbers as JSON. Cost uses the
placeholder price of ptc-bench (miss ¥1/M, hit ¥0.1/M, output ¥4/M).
"""
import argparse
import json
from pathlib import Path

PRICE = dict(miss=1.0, hit=0.1, out=4.0)


def cny(miss, hit, out):
    return round((miss * PRICE["miss"] + hit * PRICE["hit"] + out * PRICE["out"]) / 1e6, 4)


def summarize_files(files):
    runs = []
    for f in files:
        rows = json.loads(Path(f).read_text(encoding="utf-8"))
        runs.append((Path(f).parent.name, rows))
    out = []
    for run_name, rows in runs:
        suites = {}
        for r in rows:
            suite = r.get("suite")
            arm = r["arm"]
            if suite == "live-fill":
                for g in r["groups"]:
                    suites.setdefault("live-fill", {}).setdefault(arm, []).append({
                        "pass": g["passTurns"], "total": len(g["turns"]), "fill": g["fillCorrect"], "fillTotal": g["fill"],
                        "warn": g["warnCorrect"], "notice": g["noticeCorrect"], "steps": g["steps"],
                        "miss": g["inputTokens"], "hit": g["cacheReadTokens"], "out": g["outputTokens"], "wall": round(g["wallSec"], 1),
                    })
            else:
                suites.setdefault(suite, {}).setdefault(arm, []).append({
                    "pass": int(bool(r["pass"])), "total": 1, "steps": r["steps"], "miss": r["inputTokens"],
                    "hit": r["cacheReadTokens"], "out": r["outputTokens"], "wall": r.get("wallSec", 0),
                })
        for suite, arms in suites.items():
            for arm, items in arms.items():
                agg = {k: sum(i[k] for i in items) for k in ("pass", "total", "steps", "miss", "hit", "out", "wall")}
                if suite == "live-fill":
                    agg.update({"fill": sum(i["fill"] for i in items), "fillTotal": sum(i["fillTotal"] for i in items),
                                "warn": sum(i["warn"] for i in items), "notice": sum(i["notice"] for i in items)})
                agg["costCny"] = cny(agg["miss"], agg["hit"], agg["out"])
                out.append({"run": run_name, "suite": suite, "arm": arm, **agg})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    rows = summarize_files(a.files)
    print("| run | suite | arm | pass | steps | miss | hit | out | costCny |")
    print("|---|---|---|---|---|---|---|---|---|")
    for r in rows:
        passed = f"{r['pass']}/{r['total']}"
        if r["suite"] == "live-fill":
            passed += f" fill {r['fill']}/{r['fillTotal']}"
        print(f"| {r['run']} | {r['suite']} | {r['arm']} | {passed} | {r['steps']} | {r['miss']} | {r['hit']} | {r['out']} | ¥{r['costCny']:.4f} |")
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

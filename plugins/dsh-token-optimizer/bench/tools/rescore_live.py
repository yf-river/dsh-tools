#!/usr/bin/env python3
"""Re-judge live-fill turns 1-27 (the WARN/NOTICE fill turns) from saved t*.jsonl files
and update a run's _summary.json. Used after the answer-grammar wording tolerance changes;
turns 28-31 depend on workspace snapshots and are left as originally scored.

Usage: python3 bench/tools/rescore_live.py /data/ida/ai/ptc-bench/runs/<name>/_summary.json
"""
import json
import sys
from pathlib import Path

BENCH = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BENCH / "live-fill"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import contract  # noqa: E402
import rubric  # noqa: E402
import run_suite  # noqa: E402


def final_of(path):
    final = ""
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip().startswith("{"):
            continue
        try:
            event = json.loads(line)
        except Exception:
            continue
        if event.get("type") == "final":
            final = event.get("text", "")
    return final


def main(summary_path):
    summary_path = Path(summary_path)
    rows = json.loads(summary_path.read_text(encoding="utf-8"))
    for row in rows:
        if row.get("suite") != "live-fill":
            continue
        run_dir = summary_path.parent
        for grp in row["groups"]:
            gdir = run_dir / f"live-fill-g{grp['g']}" / row["arm"]
            changed = False
            for rec in grp["turns"]:
                turn = rec["turn"]
                if turn not in contract.FILL:
                    continue
                p = gdir / f"t{turn}.jsonl"
                if not p.exists():
                    continue
                ok, warn_ok, notice_ok, errs = run_suite.judge_live_turn(turn, final_of(p), [], None, None, contract, rubric)
                if rec.get("pass") != ok or rec.get("warnOk") != warn_ok or rec.get("noticeOk") != notice_ok:
                    changed = True
                rec["pass"] = ok
                rec["warnOk"] = warn_ok
                rec["noticeOk"] = notice_ok
                rec["qualityErrors"] = errs
            if changed:
                fills = [r for r in grp["turns"] if r["turn"] in contract.FILL]
                grp["warnCorrect"] = sum(1 for r in fills if r.get("warnOk"))
                grp["noticeCorrect"] = sum(1 for r in fills if r.get("noticeOk"))
                grp["fillCorrect"] = sum(1 for r in fills if r.get("warnOk") and r.get("noticeOk"))
                grp["passTurns"] = sum(1 for r in grp["turns"] if r.get("pass"))
                grp["qualityErrors"] = [f"t{r['turn']}: " + "; ".join(r["qualityErrors"]) for r in grp["turns"] if r.get("qualityErrors")]
                print(f"rescored {row['arm']} g{grp['g']}: passTurns={grp['passTurns']} fill={grp['fillCorrect']}/{len(fills)}")
    summary_path.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])

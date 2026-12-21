#!/usr/bin/env python3
"""Build bench/catalog.json from the vendored suites (ops, office, live-fill)."""
import json
from pathlib import Path

BENCH = Path(__file__).resolve().parent.parent


def main():
    tasks = []
    for p in sorted((BENCH / "ops").glob("*.task.json")):
        t = json.loads(p.read_text(encoding="utf-8"))
        tasks.append({
            "id": "ops-" + t["id"],
            "suite": "ops",
            "title": t.get("title", t["id"]),
            "taskFile": "ops/" + p.name,
            "prompt": t["prompt"],
            "timeout": round(t.get("timeoutMs", 900000) / 1000),
        })
    for suite_dir, label in (("base-v1", "office-base"), ("addendum-v1", "office-addendum")):
        for d in sorted((BENCH / "office" / suite_dir).iterdir()):
            if not d.is_dir():
                continue
            prompt = (d / "任务说明.md").read_text(encoding="utf-8")
            manifest = json.loads((d / "task_manifest.json").read_text(encoding="utf-8"))
            tasks.append({
                "id": label + "-" + d.name,
                "suite": "office",
                "set": suite_dir,
                "title": manifest.get("title", d.name),
                "taskDir": f"office/{suite_dir}/{d.name}",
                "prompt": prompt,
                "timeout": 600,
            })
    m = json.loads((BENCH / "live-fill" / "manifest.json").read_text(encoding="utf-8"))
    tasks.append({
        "id": "live-fill",
        "suite": "live-fill",
        "title": f"live-fill {m['version']} ({m['rounds']} turns)",
        "rounds": m["rounds"],
        "timeout": 180,
    })
    (BENCH / "catalog.json").write_text(json.dumps({"version": 1, "tasks": tasks}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    from collections import Counter
    print(dict(Counter(t["suite"] for t in tasks)), len(tasks))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Isolated A/B runner for dsh-prompt-overlay prompt edits.

Every run boots a fresh temp DSH_HOME that symlinks the prebuilt headless
profile; production sessions and storages are never touched. The only
difference between the old and new arm is the promptDir path passed to the
overlay plugin, and each run is checked against the prompt text actually
assembled in its session log.
"""
import argparse, concurrent.futures as cf, json, os, random, re, shutil, statistics, subprocess, sys, tempfile, time
from pathlib import Path

MODEL_OVERLAY_DEFAULT = '/data/ida/ai/ptc-bench/overlays/model-codebuddy-low.yml'
PROFILE_DEFAULT = '/data/ida/ai/ptc-bench/ab-home/profiles/ours'


def parse_args():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--prompts', required=True, help='dir of task .md files (one file per task)')
    ap.add_argument('--old', required=True, help='prompts dir for arm A (before)')
    ap.add_argument('--new', required=True, help='prompts dir for arm B (after)')
    ap.add_argument('--out', default='', help='result dir (default /tmp/prompt-ab-<ts>)')
    ap.add_argument('--profile-dir', default=PROFILE_DEFAULT)
    ap.add_argument('--profile', default='ours')
    ap.add_argument('--model-overlay', default=MODEL_OVERLAY_DEFAULT)
    ap.add_argument('--provider', default='codebuddy')
    ap.add_argument('--model', default='deepseek-v4.1-flash')
    ap.add_argument('--effort', default='low')
    ap.add_argument('--repeats', type=int, default=3)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--timeout', type=int, default=240)
    ap.add_argument('--expect-new', action='append', default=[], help='text that MUST be in the assembled system prompt of the new arm')
    ap.add_argument('--expect-old', action='append', default=[], help='text that MUST be gone from the assembled system prompt of the new arm')
    return ap.parse_args()


def patch_file(path, prompt_dir):
    path.write_text('\n'.join([
        '- id: prompt-overlay',
        '  config:',
        '    enabled: true',
        '    failOnMissing: false',
        '    warnOnDrift: false',
        '    promptDir: ' + str(prompt_dir),
    ]) + '\n')


def model_overlay(args):
    if args.model_overlay and Path(args.model_overlay).is_file():
        return args.model_overlay
    p = Path(tempfile.mkdtemp(prefix='prompt-ab-model-')) / 'model.yml'
    p.write_text('- id: agent-default-model\n  config:\n    provider: {}\n    model: {}\n    reasoningEffort: {}\n'.format(args.provider, args.model, args.effort))
    return str(p)


def session_log(home, sid):
    hits = list(home.glob('sessions/*/' + sid + '/session.v4.jsonl.zstd'))
    return hits[0] if hits else None


def system_text(log_path):
    out = subprocess.run(['zstd', '-dc', str(log_path)], capture_output=True, text=True, timeout=30).stdout
    chunks = []
    for line in out.splitlines():
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get('type') == 'system/message':
            for c in ev.get('data', {}).get('message', {}).get('content', []):
                if isinstance(c, dict) and c.get('type') == 'text':
                    chunks.append(c.get('text', ''))
    return '\n'.join(chunks)


def run_one(task, arm, rep, prompt_text, arm_patch, args, home, out, model_ov):
    cmd = ['dsh', '--profile', args.profile, '--patch', model_ov, '--patch', str(arm_patch), '--approval-policy', 'never', '--json', '-']
    env = dict(os.environ, DSH_HOME=str(home))
    t0 = time.time()
    try:
        p = subprocess.run(cmd, input=prompt_text, cwd=str(home), env=env, capture_output=True, text=True, timeout=args.timeout)
        stdout, err, rc = p.stdout, p.stderr[-2000:], p.returncode
    except subprocess.TimeoutExpired as ex:
        stdout = (ex.stdout or b'').decode('utf8', 'replace') if isinstance(ex.stdout, bytes) else (ex.stdout or '')
        err, rc = 'TIMEOUT', -9
    sec = round(time.time() - t0, 1)
    text, sid = '', None
    for line in stdout.splitlines():
        try:
            e = json.loads(line)
        except Exception:
            continue
        if e.get('type') == 'final':
            text, sid = e.get('text', ''), e.get('sessionId')
    rid = '{}-{}-{}'.format(task, arm, rep)
    (out / (rid + '.jsonl')).write_text(stdout)
    rec = {'id': rid, 'task': task, 'arm': arm, 'rep': rep, 'sid': sid, 'sec': sec, 'rc': rc, 'err': err, 'chars': len(text), 'text': text, 'system_ok': None}
    log = session_log(home, sid) if sid else None
    if log:
        sys_text = system_text(log)
        rec['system_chars'] = len(sys_text)
        if arm == 'new' and (args.expect_new or args.expect_old):
            rec['system_ok'] = all(m in sys_text for m in args.expect_new) and all(m not in sys_text for m in args.expect_old)
        elif arm == 'old' and args.expect_new:
            rec['system_ok'] = not any(m in sys_text for m in args.expect_new)
    (out / (rid + '.json')).write_text(json.dumps(rec, ensure_ascii=False, indent=1))
    return rec


def text_metrics(t):
    return {
        'chars': len(t),
        'lines': len(t.splitlines()),
        'bold_leadins': len(re.findall(r'(?m)^\*\*[^*]+\*\*', t)) + len(re.findall(r'(?m)^- \*\*[^*]+\*\*', t)),
        'bullets': len(re.findall(r'(?m)^\s*[-*] ', t)),
        'headings': len(re.findall(r'(?m)^#{1,6} ', t)),
        'numbered': len(re.findall(r'(?m)^\d+\. ', t)),
        'paragraphs': len([b for b in re.split(r'\n\s*\n', t) if b.strip()]),
    }


def summarize(res, tasks):
    out = {}
    for t in tasks:
        out[t] = {}
        for arm in ('old', 'new'):
            rows_all = [r for r in res if r['task'] == t and r['arm'] == arm]
            rows = [text_metrics(r['text']) for r in rows_all if r['rc'] == 0 and r['text']]
            agg = {'n_ok': len(rows), 'n_total': len(rows_all)}
            for k in ('chars', 'lines', 'bold_leadins', 'bullets', 'headings', 'numbered', 'paragraphs'):
                vals = [r[k] for r in rows]
                agg[k] = {'mean': round(statistics.mean(vals), 1) if vals else None, 'sd': round(statistics.stdev(vals), 1) if len(vals) > 1 else 0.0}
            out[t][arm] = agg
    return out


def render_md(summary, res, args, out):
    lines = ['# Prompt A/B report', '', '- old: ' + str(Path(args.old).resolve()), '- new: ' + str(Path(args.new).resolve()), '- repeats per task per arm: ' + str(args.repeats), '- results: ' + str(out), '']
    lines += ['| task | arm | ok/total | chars mean±sd | bold lead-ins | bullets | headings | numbered | paragraphs |', '|---|---|---|---|---|---|---|---|---|']
    for t, arms in summary.items():
        for arm in ('old', 'new'):
            a = arms[arm]
            f = lambda k: '{}±{}'.format(a[k]['mean'], a[k]['sd'])
            lines.append('| {} | {} | {}/{} | {} | {} | {} | {} | {} | {} |'.format(t, arm, a['n_ok'], a['n_total'], f('chars'), f('bold_leadins'), f('bullets'), f('headings'), f('numbered'), f('paragraphs')))
    bad = [r for r in res if r['rc'] != 0 or r['system_ok'] is False]
    lines += ['', '## Integrity', '']
    if bad:
        lines.append('- ATTENTION: ' + ', '.join('{}(rc={}, system_ok={})'.format(r['id'], r['rc'], r['system_ok']) for r in bad))
    else:
        lines.append('- all runs rc=0; system-prompt manifest checks passed where supplied')
    lines += ['', 'Numbers describe output shape only. Read several outputs per arm (raw text lives in the .json files, full event stream in .jsonl) before claiming an improvement.', '']
    return '\n'.join(lines)


def main():
    args = parse_args()
    ts = time.strftime('%Y%m%d-%H%M%S')
    out = Path(args.out) if args.out else Path(tempfile.mkdtemp(prefix='prompt-ab-' + ts + '-'))
    out.mkdir(parents=True, exist_ok=True)
    home = Path(tempfile.mkdtemp(prefix='prompt-ab-home-'))
    (home / 'profiles').mkdir()
    (home / 'profiles' / args.profile).symlink_to(Path(args.profile_dir).resolve())
    (home / 'smoke').mkdir()
    model_ov = model_overlay(args)
    tasks = {p.stem: p.read_text().strip() for p in sorted(Path(args.prompts).glob('*.md'))}
    if not tasks:
        sys.exit('no task .md files in ' + args.prompts)
    patches = {}
    for arm, d in (('old', args.old), ('new', args.new)):
        p = out / ('patch-' + arm + '.yml')
        patch_file(p, Path(d).resolve())
        patches[arm] = p
    (out / 'manifest.json').write_text(json.dumps({'ts': ts, 'home': str(home), 'old': str(Path(args.old).resolve()), 'new': str(Path(args.new).resolve()), 'tasks_dir': str(Path(args.prompts).resolve()), 'repeats': args.repeats, 'model_overlay': model_ov, 'tasks': list(tasks)}, ensure_ascii=False, indent=1))
    jobs = [(t, a, r) for t in tasks for a in ('old', 'new') for r in range(1, args.repeats + 1)]
    random.Random(ts).shuffle(jobs)
    res = []
    with cf.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(run_one, t, a, r, tasks[t], patches[a], args, home, out, model_ov) for t, a, r in jobs]
        for f in cf.as_completed(futs):
            r = f.result()
            res.append(r)
            print(r['id'], 'rc', r['rc'], 'sec', r['sec'], 'chars', r['chars'], 'sys_ok', r['system_ok'], flush=True)
    summary = summarize(res, tasks)
    (out / 'summary.json').write_text(json.dumps({'runs': [{k: v for k, v in r.items() if k != 'text'} for r in res], 'summary': summary}, ensure_ascii=False, indent=1))
    (out / 'report.md').write_text(render_md(summary, res, args, out))
    print()
    print((out / 'report.md').read_text())


if __name__ == '__main__':
    main()

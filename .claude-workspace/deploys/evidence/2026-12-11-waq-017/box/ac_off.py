#!/usr/bin/env python3
"""WAQ-017-REL (copy of the WAQ-016 ac_off.py): error/warn lines by event, before vs after the deploy restart, from minute line marks.
usage: ac_off.py <before_start> <before_end> <after_start> <after_end>  (mark timestamps)
Prints event keys and counts only (keys are normalised: digits, uuids and quoted values removed)."""
import json, re, sys, collections
LOGS = {"app": "/home/forge/.forge/daemon-746791.log", "worker": "/home/forge/.forge/daemon-801730.log"}
marks = {}
for line in open("/home/forge/backups/2026-12-11-waq-017/marks.log"):
    t, a, w = line.split(); marks[t] = {"app": int(a), "worker": int(w)}
BAD = re.compile(r"error|warn|fail|exception|unhandled|fatal|⚠|✗|reject|timeout|ECONN|denied|401|403|500", re.I)
def key(l):
    l = l.strip()
    if l.startswith("{"):
        try:
            d = json.loads(l); return f"json {d.get('level')} {d.get('event')}"
        except Exception: pass
    l = re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", "<uuid>", l)
    l = re.sub(r"'[^']*'|\"[^\"]*\"", "<s>", l)
    l = re.sub(r"\d+", "<n>", l)
    return " ".join(l.split()[:7])[:110]
def window(name, a, b):
    lines = open(LOGS[name], errors="replace").read().splitlines()[marks[a][name]:marks[b][name]]
    def bad(l):
        if l.lstrip().startswith("{"):
            try: return json.loads(l).get("level") in ("warn", "warning", "error", "fatal")
            except Exception: pass
        return bool(BAD.search(l))
    c = collections.Counter(key(l) for l in lines if bad(l))
    return len(lines), c
bs, be, as_, ae = sys.argv[1:5]
for name in LOGS:
    nb, cb = window(name, bs, be); na, ca = window(name, as_, ae)
    print(f"== {name}: before {bs}..{be} {nb} lines, {sum(cb.values())} err/warn | after {as_}..{ae} {na} lines, {sum(ca.values())} err/warn")
    for k in sorted(set(cb) | set(ca)):
        flag = "" if k in cb else "  <-- NEW"
        print(f"  before {cb[k]:>4}  after {ca[k]:>4}  {k}{flag}")

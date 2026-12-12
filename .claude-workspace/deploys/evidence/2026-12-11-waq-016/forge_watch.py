#!/usr/bin/env python3
"""WAQ-016-REL: watch the newest Forge deployment of site 3123752 on <sha> until it ends.
usage: forge_watch.py <release sha> [log id]  (token never printed). With a log id, prints that deployment's log."""
import json, os, sys, time, urllib.request

cfg = json.load(open(os.path.expanduser("~/.laravel-forge/config.json")))
BASE = f"https://forge.laravel.com/api/orgs/{cfg['organization']}/servers/1149990/sites/3123752/deployments"
HDRS = {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/json", "User-Agent": "curl/8"}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=HDRS), timeout=60) as r:
        raw = r.read()
        return json.loads(raw) if raw.strip()[:1] in (b"{", b"[") else raw.decode(errors="replace")


sha = sys.argv[1]
if len(sys.argv) > 2:
    out = get(f"{BASE}/{sys.argv[2]}/log")
    print(out if isinstance(out, str) else out.get("data", {}).get("attributes", {}).get("output", json.dumps(out)))
    sys.exit(0)
for _ in range(120):
    doc = get(BASE + "?sort=-created_at")
    rows = doc.get("data", [])[:5]
    hit = None
    for d in rows:
        a = d["attributes"]
        c = a.get("commit") or {}
        csha = c.get("hash") if isinstance(c, dict) else a.get("commit_hash")
        if (csha or "").startswith(sha[:7]):
            hit = (d["id"], a.get("status"), csha, a.get("started_at"), a.get("ended_at"))
            break
    t = time.strftime("%H:%M:%S", time.gmtime())
    if hit:
        print(t, *hit, flush=True)
        if hit[1] in ("finished", "failed", "cancelled"):
            sys.exit(0 if hit[1] == "finished" else 1)
    else:
        print(t, "no deployment on", sha[:7], "yet; newest:", [(d["id"], d["attributes"].get("status")) for d in rows[:2]], flush=True)
    time.sleep(15)
sys.exit(2)

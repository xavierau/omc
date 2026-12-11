#!/usr/bin/env python3
"""WAQ-016-REL: run one Forge site command on app.ohmyclient.io and print its output.
usage: boxcmd.py '<shell command>'   (the token is read from ~/.laravel-forge/config.json, never printed)
POST answers 202 with an empty body; the id comes from GET …/commands?sort=-created_at, matched on the text."""
import json, os, sys, time, urllib.request

cfg = json.load(open(os.path.expanduser("~/.laravel-forge/config.json")))
BASE = f"https://forge.laravel.com/api/orgs/{cfg['organization']}/servers/1149990/sites/3123752/commands"
HDRS = {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/json",
        "Content-Type": "application/json", "User-Agent": "curl/8"}


def call(url, body=None, method="GET"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers=HDRS)
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read()
        return r.status, (json.loads(raw) if raw.strip().startswith(b"{") else raw.decode(errors="replace"))


cmd = sys.argv[1].rstrip("\n")
st, _ = call(BASE, {"command": cmd}, "POST")
cid = None
for _ in range(20):
    time.sleep(2)
    _, doc = call(BASE + "?sort=-created_at")
    for item in doc.get("data", [])[:10]:
        a = item.get("attributes", {})
        if a.get("command", "").rstrip("\n") == cmd:
            cid = item["id"]; break
    if cid: break
if not cid: sys.exit(f"POST {st}; command id not found")
for _ in range(150):
    _, doc = call(f"{BASE}/{cid}")
    status = doc["data"]["attributes"].get("status")
    if status in ("finished", "failed", "timeout"): break
    time.sleep(3)
_, out = call(f"{BASE}/{cid}/output")
if isinstance(out, dict):
    out = out.get("data", {}).get("attributes", {}).get("output", out.get("output", json.dumps(out)))
print(f"[forge command {cid} {status}]")
print(out)

#!/usr/bin/env python3
"""INBOX-001 W3 r3 env step. GET site env -> save GET copy on the box (600) -> append
INBOX_ENCRYPTION_KEY -> PUT. Prints names, sizes and status codes only; never a value.
usage: env_step.py check|apply"""
import json, os, subprocess, sys, urllib.request, base64

MODE = sys.argv[1]
cfg = json.load(open(os.path.expanduser("~/.laravel-forge/config.json")))
URL = f"https://forge.laravel.com/api/orgs/{cfg['organization']}/servers/1149990/sites/3123752/environment"
HDRS = {"Authorization": f"Bearer {cfg['token']}", "Accept": "application/json",
        "Content-Type": "application/json", "User-Agent": "curl/8"}
BOXDIR = "/home/forge/backups/2026-12-10-inbox-001"


def call(method, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(URL, data=data, method=method, headers=HDRS)
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read()
        return r.status, (json.loads(raw) if raw else None)


def env_text(doc):
    d = doc.get("data", doc)
    a = d.get("attributes", d)
    for k in ("content", "environment"):
        if isinstance(a.get(k), str):
            return a[k]
    raise SystemExit(f"no env text field; keys={list(a.keys())}")


key = open(os.path.expanduser("~/.config/omc-inbox/inbox-encryption-key")).read().strip()
assert len(base64.b64decode(key, validate=True)) == 32, "key does not decode to 32 bytes"

status, doc = call("GET")
text = env_text(doc)
names = [l.split("=", 1)[0] for l in text.splitlines() if "=" in l and not l.startswith("#")]
present = "INBOX_ENCRYPTION_KEY" in names
print(f"GET {status}: {len(text)} bytes, {len(names)} keys, INBOX_ENCRYPTION_KEY present={present}")
if MODE == "check":
    sys.exit(0)
if present:
    raise SystemExit("key already present; refusing to append a second line")

save = subprocess.run(["ssh", "forge@34.158.58.133",
                       f"umask 077; cat > {BOXDIR}/forge-env-before.env && wc -c < {BOXDIR}/forge-env-before.env"],
                      input=text.encode(), capture_output=True)
if save.returncode != 0 or int(save.stdout.strip() or 0) != len(text.encode()):
    raise SystemExit(f"GET copy not saved on the box (rc {save.returncode}); stopping before PUT")
print(f"GET copy saved: {BOXDIR}/forge-env-before.env ({save.stdout.decode().strip()} bytes)")

new = text if text.endswith("\n") else text + "\n"
new += f"INBOX_ENCRYPTION_KEY={key}\n"
status, _ = call("PUT", {"environment": new})
print(f"PUT {status}")
status, doc = call("GET")
after = env_text(doc)
n_after = [l.split("=", 1)[0] for l in after.splitlines() if "=" in l and not l.startswith("#")]
print(f"GET after {status}: {len(n_after)} keys (+{len(n_after)-len(names)}), "
      f"INBOX_ENCRYPTION_KEY count={n_after.count('INBOX_ENCRYPTION_KEY')}, "
      f"others unchanged={after.replace(f'INBOX_ENCRYPTION_KEY={key}', '').rstrip() == text.rstrip()}")

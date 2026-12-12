#!/usr/bin/env python3
"""WAQ-017-REL: ONE Gemini Decisions call from the box with the prod key.
The key is read from the site .env inside this process and never printed. The body is decisions-body.json,
produced locally by the shipped buildDecisionsRequest('remove me from your list') (no diner data).
Prints the HTTP status and, per question, choice / confidence / probabilities; on 429 the quotaId(s)."""
import json, time, urllib.request, urllib.error
URL = "https://generativelanguage.googleapis.com/v1beta/decisions"
key = None
for line in open("/home/forge/app.ohmyclient.io/.env"):
    if line.startswith("GEMINI_API_KEY="):
        key = line.split("=", 1)[1].strip().strip('"').strip("'")
if not key:
    raise SystemExit("GEMINI_API_KEY absent")
body = open("/home/forge/backups/2026-12-11-waq-017/decisions-body.json", "rb").read()
req = urllib.request.Request(URL, data=body, method="POST",
                             headers={"content-type": "application/json", "x-goog-api-key": key})
t0 = time.time()
try:
    with urllib.request.urlopen(req, timeout=30) as r:
        status, raw = r.status, r.read()
except urllib.error.HTTPError as e:
    status, raw = e.code, e.read()
ms = int((time.time() - t0) * 1000)
print(f"at {time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} http {status} in {ms} ms")
print("input:", json.loads(body)["input"], "| model:", json.loads(body)["model"], "| questions:", list(json.loads(body)["questions"]))
try:
    doc = json.loads(raw)
except Exception:
    print("non-JSON body, bytes:", len(raw)); raise SystemExit(1)
if status == 200:
    for k, a in (doc.get("answers") or {}).items():
        print(f"answer {k}: choice={a.get('choice')} confidence={a.get('confidence')} probabilities={a.get('probabilities')}")
    extra = sorted(set(doc) - {"answers"})
    print("other top-level keys:", extra)
else:
    err = doc.get("error", {})
    print("error code", err.get("code"), "status", err.get("status"))
    print("message:", str(err.get("message", ""))[:300])
    for d in err.get("details", []) or []:
        for v in d.get("violations", []) or []:
            print("quotaId:", v.get("quotaId"), "quotaMetric:", v.get("quotaMetric"))

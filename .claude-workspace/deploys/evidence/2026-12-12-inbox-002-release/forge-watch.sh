#!/usr/bin/env bash
# usage: forge-watch.sh [deployment_id]  -- newest deployments of site 3123752 (token never printed)
eval "$(python3 -c 'import json,os;c=json.load(open(os.path.expanduser("~/.laravel-forge/config.json")));print("TOKEN="+c["token"]+" ORG="+c["organization"])')"
B="https://forge.laravel.com/api/orgs/$ORG/servers/1149990/sites/3123752"
f() { curl -sS -A curl/8 -H "Authorization: Bearer $TOKEN" -H 'Accept: application/json' "$@"; }
if [ -n "$1" ]; then f "$B/deployments/$1/log"; exit; fi
f "$B/deployments?sort=-created_at&page%5Bsize%5D=3" | python3 -c '
import json,sys,datetime
d=json.load(sys.stdin)
for x in d["data"][:3]:
  a=x["attributes"]; c=a.get("commit") or {}
  print(datetime.datetime.utcnow().strftime("%H:%M:%S"), x["id"], a.get("status"), c.get("hash") if isinstance(c,dict) else c, a.get("created_at"), a.get("ended_at") or a.get("finished_at"))'

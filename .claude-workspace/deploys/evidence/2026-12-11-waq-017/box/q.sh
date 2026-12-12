#!/usr/bin/env bash
# WAQ-017-REL (copy of the INBOX-001 q.sh). usage: q.sh <sqlfile> <outfile>
# Runs SQL via the Supabase Management API; token from the site .env, never printed.
set -euo pipefail
umask 077
TOKEN=$(grep -E '^SUPABASE_ACCESS_TOKEN=' /home/forge/app.ohmyclient.io/.env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
BODY=$(mktemp); HDR=$(mktemp); trap 'rm -f "$BODY" "$HDR"' EXIT
python3 -c 'import json,sys; print(json.dumps({"query": open(sys.argv[1]).read()}))' "$1" > "$BODY"
printf 'Authorization: Bearer %s\n' "$TOKEN" > "$HDR"
code=$(curl -sS -o "$2" -w '%{http_code}' -X POST -H @"$HDR" -H 'Content-Type: application/json' --data-binary @"$BODY" https://api.supabase.com/v1/projects/uzimqndenngebzgndlhd/database/query)
echo "http $code"

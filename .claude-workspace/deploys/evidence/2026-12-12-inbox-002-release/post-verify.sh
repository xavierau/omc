#!/usr/bin/env bash
# INBOX-002 W3 post-deploy provenance + HTTP check (read-only). Prints no secret. usage: post-verify.sh <old_build_id>
OLD="$1"; cd /home/forge/app.ohmyclient.io || exit 1
echo "at $(date -u +%FT%TZ)"
echo "HEAD $(git rev-parse HEAD)"
python3 -c 'import json;d=json.load(open("RELEASE.json"));print("RELEASE source_commit",d.get("source_commit"),"source_ref",d.get("source_ref"),"build_id",d.get("build_id"))'
bid=$(cat .next/BUILD_ID); echo "BUILD_ID $bid"
git status --short | head -5
for d in .next/server/route-cache .next/standalone/.next/server/route-cache; do echo "route-cache $d: $(if [ -d $d ]; then echo "present, $(find $d -type f | wc -l) files, old-id files $(grep -rl "$OLD" $d 2>/dev/null | wc -l)"; else echo absent; fi)"; done
sudo -n supervisorctl status daemon-746791:* daemon-801730:*
login=$(curl -sS https://app.ohmyclient.io/login -w '\n%{http_code}')
echo "login http $(printf '%s' "$login" | tail -1)"
echo "login embeds new id: $(printf '%s' "$login" | grep -o "$bid" | wc -l); old $OLD: $(printf '%s' "$login" | grep -o "$OLD" | wc -l)"
chunk=$(printf '%s' "$login" | grep -oE '/_next/static/[^"]+\.js' | head -1)
echo "chunk $chunk http $(curl -sS -o /dev/null -w '%{http_code}' "https://app.ohmyclient.io$chunk")"
echo "health public $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/health) local $(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/health)"
U=$(python3 -c 'import uuid;print(uuid.uuid4())')
for p in /api/dashboard/inbox /api/dashboard/inbox/unread /api/dashboard/inbox/assignees; do echo "unauth GET $p $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io$p)"; done
echo "unauth POST /api/dashboard/inbox/<random $U>/assign $(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"action":"assign_to_me"}' https://app.ohmyclient.io/api/dashboard/inbox/$U/assign)"
grep -E "MemAvailable" /proc/meminfo; df -m / | tail -1; uptime

#!/usr/bin/env bash
# INBOX-001 W3 r4 post-deploy provenance check (read-only). Prints no secret.
cd /home/forge/app.ohmyclient.io || exit 1
echo "at $(date -u +%FT%TZ)"
echo "HEAD $(git rev-parse HEAD)"
python3 -c 'import json;d=json.load(open("RELEASE.json"));print("RELEASE source_commit",d.get("source_commit"),"source_ref",d.get("source_ref"),"build_id",d.get("build_id"))'
bid=$(cat .next/BUILD_ID); echo "BUILD_ID $bid"
git status --short | head -5
echo "route-cache: $(ls -d .next/server/route-cache 2>/dev/null || echo absent)"
if [ -d .next/server/route-cache ]; then echo "route-cache files: $(find .next/server/route-cache -type f | wc -l); with old id TF7bbu0R0s8KUgliKZUQh: $(grep -rl TF7bbu0R0s8KUgliKZUQh .next/server/route-cache 2>/dev/null | wc -l)"; fi
sudo -n supervisorctl status daemon-746791:* daemon-801730:*
login=$(curl -sS https://app.ohmyclient.io/login -w '\n%{http_code}')
echo "login http $(printf '%s' "$login" | tail -1)"
echo "login embeds new id: $(printf '%s' "$login" | grep -o "$bid" | wc -l); old TF7bbu0R0s8KUgliKZUQh: $(printf '%s' "$login" | grep -o TF7bbu0R0s8KUgliKZUQh | wc -l)"
chunk=$(printf '%s' "$login" | grep -oE '/_next/static/[^"]+\.js' | head -1)
echo "chunk $chunk http $(curl -sS -o /dev/null -w '%{http_code}' "https://app.ohmyclient.io$chunk")"
echo "health public $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/health) local $(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/health)"
echo "inbox unauth GET $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/dashboard/inbox)"
echo "inbox unread unauth GET $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/dashboard/inbox/unread)"
echo "inbox-prune no bearer GET $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/cron/inbox-prune) POST $(curl -sS -o /dev/null -w '%{http_code}' -X POST https://app.ohmyclient.io/api/cron/inbox-prune) wrong bearer $(curl -sS -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer wrong' https://app.ohmyclient.io/api/cron/inbox-prune)"
grep -E "MemAvailable" /proc/meminfo; df -m / | tail -1; uptime

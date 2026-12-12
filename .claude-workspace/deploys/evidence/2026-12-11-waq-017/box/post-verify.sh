#!/usr/bin/env bash
# WAQ-017-REL (copy of the WAQ-016 one) post-deploy provenance check (read-only). Prints no secret.
cd /home/forge/app.ohmyclient.io || exit 1
echo "at $(date -u +%FT%TZ)"
echo "HEAD $(git rev-parse HEAD)"
python3 -c 'import json;d=json.load(open("RELEASE.json"));print("RELEASE source_commit",d.get("source_commit"),"source_ref",d.get("source_ref"),"build_id",d.get("build_id"))'
bid=$(cat .next/BUILD_ID); echo "BUILD_ID $bid"
git status --short | head -5
echo "route-cache: $(ls -d .next/server/route-cache 2>/dev/null || echo absent)"
if [ -d .next/server/route-cache ]; then echo "route-cache files: $(find .next/server/route-cache -type f | wc -l); with old id _NashKANAU6iG9w0WhcKd: $(grep -rl _NashKANAU6iG9w0WhcKd .next/server/route-cache 2>/dev/null | wc -l)"; fi
sudo -n supervisorctl status daemon-746791:* daemon-801730:*
login=$(curl -sS https://app.ohmyclient.io/login -w '\n%{http_code}')
echo "login http $(printf '%s' "$login" | tail -1)"
echo "login embeds new id: $(printf '%s' "$login" | grep -o "$bid" | wc -l); old _NashKANAU6iG9w0WhcKd: $(printf '%s' "$login" | grep -o _NashKANAU6iG9w0WhcKd | wc -l)"
chunk=$(printf '%s' "$login" | grep -oE '/_next/static/[^"]+\.js' | head -1)
echo "chunk $chunk http $(curl -sS -o /dev/null -w '%{http_code}' "https://app.ohmyclient.io$chunk")"
echo "health public $(curl -sS -o /dev/null -w '%{http_code}' https://app.ohmyclient.io/api/health) local $(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/health)"
grep -E "MemAvailable" /proc/meminfo; df -m / | tail -1; uptime

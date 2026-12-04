#!/usr/bin/env bash
# Exercises deploy.sh's clear_route_cache against a throwaway .next/ tree.
# The function is extracted from deploy.sh itself (not copied), so this tests
# the code that ships. Run: bash scripts/deploy-clear-route-cache.test.sh
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
fn=$(awk '/^clear_route_cache\(\) \{/,/^\}/' "$repo/deploy.sh")
[ -n "$fn" ] || { echo "FAIL: clear_route_cache not found in deploy.sh"; exit 1; }
eval "$fn"

work=$(mktemp -d)
trap 'chmod -R u+w "$work" 2>/dev/null || true; rm -rf "$work"' EXIT
fail=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }

root=.next/server/route-cache
standalone=.next/standalone/.next/server/route-cache

# 1. Both caches present → both removed, siblings untouched.
cd "$work"
mkdir -p "$root/APP_PAGE/x/\$" "$standalone/APP_PAGE/x/\$" .next/server/app .next/static
echo old > "$root/APP_PAGE/x/\$/login.html"
echo old > "$standalone/APP_PAGE/x/\$/login.html"
echo keep > .next/server/app/login.html
out=$( (clear_route_cache "$root" "$standalone") 2>&1 ); status=$?
echo "$out"
check "exit 0 when both caches exist" '[ "$status" -eq 0 ]'
check "site-root route-cache removed" '[ ! -e "$root" ]'
check "standalone route-cache removed" '[ ! -e "$standalone" ]'
check "build output next to it kept" '[ -f .next/server/app/login.html ] && [ -d .next/static ]'

# 2. Absent caches (first deploy) → exit 0.
out=$( (clear_route_cache "$root" "$standalone") 2>&1 ); status=$?
echo "$out"
check "exit 0 when caches are absent" '[ "$status" -eq 0 ]'

# 3. Not removable (read-only parent) → non-zero with a clear message.
mkdir -p "$root/APP_PAGE/x"
echo old > "$root/APP_PAGE/x/login.html"
chmod 555 .next/server "$root" "$root/APP_PAGE" "$root/APP_PAGE/x"
set +e
out=$( (clear_route_cache "$root" "$standalone") 2>&1 ); status=$?
set -e
echo "$out"
chmod -R u+w .next
check "non-zero exit when the dir cannot be removed" '[ "$status" -ne 0 ]'
check "message names the dir and the risk" 'printf "%s" "$out" | grep -q "Could not remove $root — the app would serve pages from an older build"'

[ "$fail" -eq 0 ] && echo "PASS" || { echo "FAILED"; exit 1; }

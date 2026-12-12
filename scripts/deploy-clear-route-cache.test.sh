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

# --- Ordering: the clear runs only while the app is stopped -------------------
# restart_daemon / resolve_daemon / clear_app_route_cache come from deploy.sh too.
# supervisorctl is reached as `sudo -n /usr/bin/supervisorctl`, so the PATH shim
# is `sudo`; it forwards to a stub that keeps the daemon state in a file and logs
# each stop/start/restart with whether the route cache existed at that moment.
for f in resolve_daemon restart_daemon clear_app_route_cache; do
  body=$(awk "/^$f\\(\\) \\{/,/^\\}/" "$repo/deploy.sh")
  [ -n "$body" ] || { echo "FAIL: $f not found in deploy.sh"; exit 1; }
  eval "$body"
done

bin="$work/bin"; mkdir -p "$bin"
export STUB_STATE="$work/state" STUB_LOG="$work/calls" STUB_WORK="$work"
cat > "$bin/sudo" <<'SH'
#!/usr/bin/env bash
[ "${1:-}" = -n ] && shift
[ "${1:-}" = /usr/bin/supervisorctl ] || exit 1   # only supervisorctl is granted
shift
verb=$1
cache=absent
{ [ -e "$STUB_WORK/.next/server/route-cache" ] || [ -e "$STUB_WORK/.next/standalone/.next/server/route-cache" ]; } && cache=present
case "$verb" in
  status) echo "${2%:\*}:${2%:\*}_00   $(cat "$STUB_STATE")   pid 1, uptime 0:00:01" ;;
  stop)   echo "stop cache=$cache" >> "$STUB_LOG"; echo STOPPED > "$STUB_STATE" ;;
  start|restart) echo "$verb cache=$cache" >> "$STUB_LOG"; echo RUNNING > "$STUB_STATE" ;;
esac
SH
chmod +x "$bin/sudo"
export PATH="$bin:$PATH"

seed() { echo "$1" > "$STUB_STATE"; : > "$STUB_LOG"; mkdir -p "$root/APP_PAGE" "$standalone/APP_PAGE"; echo old > "$root/APP_PAGE/p.html"; echo old > "$standalone/APP_PAGE/p.html"; }
run() { set +e; out=$( set -euo pipefail; "$@" 2>&1 ); status=$?; set -e; echo "$out"; }
app=(restart_daemon "app" "standalone/server\.js|npm start|next start" "daemon-746791")

# 4. App RUNNING → stop (cache still there) → clear → start (cache gone).
seed RUNNING
run "${app[@]}" clear_app_route_cache
check "running app: exit 0" '[ "$status" -eq 0 ]'
check "running app: calls are exactly stop → start, cleared in between" '[ "$(cat "$STUB_LOG")" = "$(printf "stop cache=present\nstart cache=absent")" ]'
check "running app: both caches removed" '[ ! -e "$root" ] && [ ! -e "$standalone" ]'

# 5. App not RUNNING → clear → start, no stop.
seed STOPPED
run "${app[@]}" clear_app_route_cache
check "stopped app: exit 0" '[ "$status" -eq 0 ]'
check "stopped app: calls are exactly start, after the clear" '[ "$(cat "$STUB_LOG")" = "start cache=absent" ]'

# 6. Clear fails while stopped → exit 1, app left stopped, message says how to recover.
seed RUNNING
chmod 555 .next/server "$root"
run "${app[@]}" clear_app_route_cache
chmod -R u+w .next
check "failed clear: non-zero exit" '[ "$status" -ne 0 ]'
check "failed clear: stopped, never started" '[ "$(cat "$STUB_LOG")" = "stop cache=present" ]'
check "failed clear: message says stopped and how to start it" 'printf "%s" "$out" | grep -q "is STOPPED" && printf "%s" "$out" | grep -qF "sudo supervisorctl start daemon-746791:*"'

# 7. No hook (the worker) → plain restart, as before.
seed RUNNING
run restart_daemon "worker" "start-worker" "daemon-801730"
check "worker: exit 0 with a plain restart" '[ "$status" -eq 0 ] && [ "$(cat "$STUB_LOG")" = "restart cache=present" ]'

[ "$fail" -eq 0 ] && echo "PASS" || { echo "FAILED"; exit 1; }

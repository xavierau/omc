#!/usr/bin/env bash
# Scope check for WAQ-016-REL. Read-only.
cd /Users/xavierau/Code/js/whatsapp-crm--waq-015
echo "at $(date -u +%FT%TZ)"
rtk proxy git fetch origin -q
echo "main $(rtk proxy git rev-parse origin/main) develop $(rtk proxy git rev-parse origin/develop)"
echo "== commits origin/main..origin/develop (first-parent)"
rtk proxy git log --first-parent --format='%h %s' origin/main..origin/develop
echo "== all commits"
rtk proxy git log --format='%h %s' origin/main..origin/develop
echo "== tree diff main...develop paths outside .claude-workspace/"
rtk proxy git diff --name-only origin/main origin/develop | grep -v '^\.claude-workspace/' > /tmp/scope-paths.$$
cat /tmp/scope-paths.$$
ALLOWED='^(src/application/prompt-marketing-optin\.ts|src/domain/services/should-prompt-optin\.ts|debugging_journals/2026-12-10-optin-prompt-after-stop\.md|\.claude/kanban\.json|.*(__tests__/|\.test\.ts$).*)$'
bad=0
while read -r p; do
  if ! printf '%s' "$p" | grep -Eq "$ALLOWED"; then echo "NOT ALLOWED: $p"; bad=1; fi
  case "$p" in supabase/migrations/*|package.json|package-lock.json|deploy.sh|scripts/*) echo "FORBIDDEN: $p"; bad=1;; esac
done < /tmp/scope-paths.$$
tests=$(grep -cE '(__tests__/|\.test\.ts$)' /tmp/scope-paths.$$)
echo "test files: $tests (allowed 3)"; [ "$tests" -le 3 ] || bad=1
for t in $(grep -E '(__tests__/|\.test\.ts$)' /tmp/scope-paths.$$); do echo "test: $t"; done
rm -f /tmp/scope-paths.$$
[ $bad = 0 ] && echo "SCOPE: PASS" || echo "SCOPE: FAIL"

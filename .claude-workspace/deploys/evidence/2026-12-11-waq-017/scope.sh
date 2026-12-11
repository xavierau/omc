#!/usr/bin/env bash
# Scope check for WAQ-017-REL. Read-only.
# Rule (brief): origin/main..origin/develop = #284 (WAQ-017) + docs #282/#283; the only migration is 116;
# no package/lockfile/deploy.sh/release.sh change.
cd /Users/xavierau/Code/js/whatsapp-crm--waq-017-rel
echo "at $(date -u +%FT%TZ)"
rtk proxy git fetch origin -q
echo "main $(rtk proxy git rev-parse origin/main) develop $(rtk proxy git rev-parse origin/develop)"
echo "== commits origin/main..origin/develop (first-parent)"
rtk proxy git log --first-parent --format='%h %s' origin/main..origin/develop
echo "== all commits"
rtk proxy git log --format='%h %s' origin/main..origin/develop
bad=0
fp=$(rtk proxy git log --first-parent --format='%s' origin/main..origin/develop)
for pr in '#284' '#283' '#282'; do printf '%s' "$fp" | grep -q "$pr" || { echo "MISSING PR $pr"; bad=1; }; done
extra=$(printf '%s\n' "$fp" | grep -vE '\(#284\)$|pull request #28[23] ' || true)
[ -z "$extra" ] || { echo "EXTRA first-parent commits:"; echo "$extra"; bad=1; }
echo "== docs PRs #282/#283 (main..8b1e4ea9) paths outside .claude-workspace/"
docs_out=$(rtk proxy git diff --name-only origin/main 8b1e4ea9 | grep -vE '^(\.claude-workspace/|\.claude/kanban\.json$)' || true)
echo "[${docs_out}]"; [ -z "$docs_out" ] || bad=1
echo "== tree diff main...develop outside .claude-workspace/"
rtk proxy git diff --name-only origin/main origin/develop | grep -v '^\.claude-workspace/' > /tmp/scope17.$$
cat /tmp/scope17.$$
echo "== every one of those paths changed by #284 (8b1e4ea9..18f983a9)?"
rtk proxy git diff --name-only 8b1e4ea9 18f983a9 > /tmp/scope17pr.$$
while read -r p; do grep -qxF "$p" /tmp/scope17pr.$$ || { echo "NOT FROM #284: $p"; bad=1; }; done < /tmp/scope17.$$
echo "== migrations"
rtk proxy git diff --name-status origin/main origin/develop -- supabase/
mig=$(rtk proxy git diff --name-only origin/main origin/develop -- supabase/)
[ "$mig" = "supabase/migrations/116_inbound_classification_opt_out.sql" ] || { echo "MIGRATION SET NOT AS EXPECTED"; bad=1; }
echo "== forbidden (package, lockfile, deploy.sh, release.sh)"
f=$(grep -E '^(package\.json|package-lock\.json|.*lock.*\.(json|yaml)|deploy\.sh|scripts/deploy\.sh|scripts/release\.sh)$' /tmp/scope17.$$ || true)
echo "[${f}]"; [ -z "$f" ] || bad=1
echo "== migration 116 statements (additive check)"
rtk proxy git show origin/develop:supabase/migrations/116_inbound_classification_opt_out.sql | grep -vE '^\s*--' | grep -oiE '^\s*(ALTER TABLE|ADD COLUMN|DROP CONSTRAINT|ADD CONSTRAINT|DROP TABLE|DROP COLUMN|DELETE|UPDATE|INSERT|TRUNCATE)[^;]*' | sed 's/^ *//'
rtk proxy git show origin/develop:supabase/migrations/116_inbound_classification_opt_out.sql | grep -vE '^\s*--' | grep -qiE 'DROP (TABLE|COLUMN)|DELETE|UPDATE |INSERT|TRUNCATE' && { echo "NON-ADDITIVE STATEMENT"; bad=1; }
rm -f /tmp/scope17.$$ /tmp/scope17pr.$$
[ $bad = 0 ] && echo "SCOPE: PASS" || echo "SCOPE: FAIL"

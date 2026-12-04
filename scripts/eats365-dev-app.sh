#!/bin/sh
# EATS-001 P1: run the app for the Eats365 test center against LOCAL Supabase
# only (threat R12), with the bare contract paths on the tunnel hostname.
#
#   scripts/eats365-dev-app.sh            # then, in another shell: scripts/eats365-dev-tunnel.sh
#
# Env file (default ~/.config/omc-eats365-tunnel/local-supabase.env, mode 600):
# NEXT_PUBLIC_SUPABASE_URL (must be localhost / 127.0.0.1), NEXT_PUBLIC_SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY of the local stack. Outbound keys are replaced with
# dummies so nothing from .env.local can send a WhatsApp message or charge (R4).
set -eu
ENV_FILE="${EATS365_LOCAL_ENV:-$HOME/.config/omc-eats365-tunnel/local-supabase.env}"
[ -r "$ENV_FILE" ] || { echo "eats365-dev-app: no env file at $ENV_FILE" >&2; exit 1; }
set -a
. "$ENV_FILE"
set +a
refuse() { echo "eats365-dev-app: refusing, NEXT_PUBLIC_SUPABASE_URL is not a local Supabase" >&2; exit 2; }
# A prefix match alone passes http://localhost:1@remote.example.com (host remote.example.com), so
# refuse any '@' and then judge the parsed host with the setup script's own guard (review H8).
# Node strips the guard's types; any failure there refuses too.
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  *@*) refuse ;;
  http://127.0.0.1:*|http://localhost:*) ;;
  *) refuse ;;
esac
GUARD="$(cd "$(dirname "$0")" && pwd)/eats365-crm-setup-guard.ts"
node --no-warnings --input-type=module -e \
  'const { localSupabaseUrl } = await import(process.argv[1]); process.exit(localSupabaseUrl(process.argv[2]) ? 0 : 1)' \
  "$GUARD" "$NEXT_PUBLIC_SUPABASE_URL" || refuse
export EATS365_CRM_HOSTS="${EATS365_CRM_HOSTS:-omc-eats365-dev.activedevelopment.cloud}"
for k in KAPSO_API_KEY KAPSO_WEBHOOK_SECRET STRIPE_SECRET_KEY GEMINI_API_KEY FLOWFORGE_API_TOKEN LAYOUT_SERVICE_API_KEY; do
  export "$k=eats365-p1-disabled"
done
unset REDIS_URL SUPABASE_URL 2>/dev/null || true
cd "$(dirname "$0")/.."
# r6: keep this run's output for diagnosis (Eats365 log lines carry no key, value or full Sid).
# Dir 700, file 600, emptied at each start.
LOG_DIR="$HOME/.config/omc-eats365-tunnel/logs"
LOG="$LOG_DIR/dev-app.log"
mkdir -p "$LOG_DIR" && chmod 700 "$LOG_DIR"
( umask 077 && : > "$LOG" ) && chmod 600 "$LOG"
echo "eats365-dev-app: logging to $LOG"
npx next dev -p "${PORT:-3130}" 2>&1 | tee -a "$LOG"

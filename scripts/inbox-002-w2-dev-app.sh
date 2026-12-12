#!/bin/sh
# INBOX-002 W2: the two-staff assignment walk against this tree's LOCAL Supabase
# (slot 16, ports 5616x) with the dev fake WhatsApp provider (nothing can reach Kapso).
#
#   scripts/inbox-002-w2-dev-app.sh seed       # seed restaurants A + B, two A staff logins (~/.config/inbox-002-w2/staff.env)
#   scripts/inbox-002-w2-dev-app.sh            # next dev on $PORT (slot port, default 3160)
#   scripts/inbox-002-w2-dev-app.sh nokey      # the same app with INBOX_ENCRYPTION_KEY unset (AC-12 "inbox unavailable")
#   scripts/inbox-002-w2-dev-app.sh cleanup    # remove the seed rows and logins
#
# Local env file (default ~/.config/inbox-002-w2/local-supabase.env, mode 600):
# NEXT_PUBLIC_SUPABASE_URL (localhost / 127.0.0.1), NEXT_PUBLIC_SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY. Every outbound key from .env.local is replaced by a dummy
# (process env wins over .env files), so the walk cannot message, charge or call a model.
set -eu
ENV_FILE="${INBOX_W2_LOCAL_ENV:-$HOME/.config/inbox-002-w2/local-supabase.env}"
[ -r "$ENV_FILE" ] || { echo "inbox-002-w2: no env file at $ENV_FILE" >&2; exit 1; }
set -a
. "$ENV_FILE"
set +a
refuse() { echo "inbox-002-w2: refusing, NEXT_PUBLIC_SUPABASE_URL is not a local Supabase" >&2; exit 2; }
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  *@*) refuse ;;
  http://127.0.0.1:*|http://localhost:*) ;;
  *) refuse ;;
esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
node --no-warnings --input-type=module -e \
  'const { localSupabaseUrl } = await import(process.argv[1]); process.exit(localSupabaseUrl(process.argv[2]) ? 0 : 1)' \
  "$ROOT/scripts/eats365-crm-setup-guard.ts" "$NEXT_PUBLIC_SUPABASE_URL" || refuse

KEY_DIR="$HOME/.config/inbox-002-w2"
KEY_FILE="$KEY_DIR/inbox-key"
mkdir -p "$KEY_DIR" && chmod 700 "$KEY_DIR"
[ -s "$KEY_FILE" ] || ( umask 077 && openssl rand -base64 32 > "$KEY_FILE" )
chmod 600 "$KEY_FILE"
INBOX_ENCRYPTION_KEY="$(cat "$KEY_FILE")"
export INBOX_ENCRYPTION_KEY
export PGPORT="${PGPORT:-56162}"
cd "$ROOT"

case "${1:-run}" in
  seed) exec npx tsx scripts/inbox-002-w2-seed.ts ;;
  cleanup) exec npx tsx scripts/inbox-002-w2-seed.ts cleanup ;;
  nokey) INBOX_ENCRYPTION_KEY="" ;;
  run) ;;
  *) echo "inbox-002-w2: unknown command $1" >&2; exit 64 ;;
esac

export WHATSAPP_PROVIDER=fake
for k in KAPSO_API_KEY KAPSO_WEBHOOK_SECRET GEMINI_API_KEY FLOWFORGE_API_TOKEN LAYOUT_SERVICE_API_KEY STRIPE_SECRET_KEY GCP_PROJECT_ID GCP_QUEUE_NAME; do
  export "$k=inbox-002-w2-disabled"
done
export STRIPE_MODE=test DEMO_RESTAURANT_ID=00000000-0000-4000-8000-000000000000
PORT="${PORT:-3160}"
export APP_URL="http://localhost:$PORT" NEXT_PUBLIC_APP_URL="http://localhost:$PORT"
unset REDIS_URL SUPABASE_URL 2>/dev/null || true
exec npx next dev -p "$PORT"

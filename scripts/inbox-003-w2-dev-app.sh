#!/bin/sh
# INBOX-003 W2: the media UI walk against this tree's LOCAL Supabase (slot 18,
# ports 5618x, scripts/inbox-003-w2-stack.sh) with the fake WhatsApp provider
# and a fake Kapso media API on 127.0.0.1:4180 (scripts/inbox-003-w2-fake-kapso.mjs).
# No REDIS_URL: the media job runs deferred past the webhook response (W1a's real path).
#
#   scripts/inbox-003-w2-dev-app.sh seed | cleanup | run (default)
#   W2_LOCALE=en scripts/inbox-003-w2-dev-app.sh run    # the UI locale (default zh-HK)
#
# Env file (default ~/.config/inbox-003-w2/local-supabase.env, mode 600):
# NEXT_PUBLIC_SUPABASE_URL (127.0.0.1/localhost), NEXT_PUBLIC_SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY. Every other outbound key is a dummy.
set -eu
ENV_FILE="${INBOX_W2_LOCAL_ENV:-$HOME/.config/inbox-003-w2/local-supabase.env}"
[ -r "$ENV_FILE" ] || { echo "inbox-003-w2: no env file at $ENV_FILE" >&2; exit 1; }
set -a; . "$ENV_FILE"; set +a
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  *@*) echo "inbox-003-w2: refusing a non-local Supabase" >&2; exit 2 ;;
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "inbox-003-w2: refusing a non-local Supabase" >&2; exit 2 ;;
esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HOME/.config/inbox-003-w2"
mkdir -p "$DIR" && chmod 700 "$DIR"
for f in inbox-key cron-secret webhook-secret; do
  [ -s "$DIR/$f" ] || ( umask 077 && openssl rand -base64 32 > "$DIR/$f" )
done
INBOX_ENCRYPTION_KEY="$(cat "$DIR/inbox-key")"
CRON_SECRET="$(cat "$DIR/cron-secret")"
KAPSO_WEBHOOK_SECRET="$(cat "$DIR/webhook-secret")"
export INBOX_ENCRYPTION_KEY CRON_SECRET KAPSO_WEBHOOK_SECRET
export PGPORT="${PGPORT:-56182}"
cd "$ROOT"

case "${1:-run}" in
  seed) exec npx tsx scripts/inbox-003-w2-seed.ts ;;
  cleanup) exec npx tsx scripts/inbox-003-w2-seed.ts cleanup ;;
  run) ;;
  *) echo "inbox-003-w2: unknown command $1" >&2; exit 64 ;;
esac

export WHATSAPP_PROVIDER=fake
for k in GEMINI_API_KEY FLOWFORGE_API_TOKEN LAYOUT_SERVICE_API_KEY STRIPE_SECRET_KEY GCP_PROJECT_ID GCP_QUEUE_NAME; do
  export "$k=inbox-003-w2-disabled"
done
export KAPSO_API_KEY=inbox-003-w2-fake-kapso-key INBOX_MEDIA_KAPSO_BASE_URL=http://127.0.0.1:4180 INBOX_MEDIA_AI=off
export STRIPE_MODE=test DEMO_RESTAURANT_ID=00000000-0000-4000-8000-000000000000
export NEXT_PUBLIC_DEFAULT_LOCALE="${W2_LOCALE:-zh-HK}"
PORT="${PORT:-3180}"
export APP_URL="http://localhost:$PORT" NEXT_PUBLIC_APP_URL="http://localhost:$PORT"
unset REDIS_URL SUPABASE_URL 2>/dev/null || true
exec npx next dev -p "$PORT"

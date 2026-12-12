#!/bin/sh
# INBOX-003 W1a: the media walk against this tree's LOCAL Supabase (slot 15,
# ports 5615x, scripts/inbox-003-w1a-stack.sh) with the fake WhatsApp provider
# and a fake Kapso media API on 127.0.0.1:4010 (scripts/inbox-003-w1a-fake-kapso.mjs).
# No REDIS_URL: the media job runs deferred past the webhook response.
# W1a-fix1: W1A_REDIS_URL (a private redis-server, e.g. redis://127.0.0.1:6395)
# runs the BullMQ path instead; `worker` starts scripts/start-worker.ts with the
# same env (the walk spawns and stops it).
#
#   scripts/inbox-003-w1a-dev-app.sh seed | cleanup | worker | run (default)
#
# Env file (default ~/.config/inbox-003-w1a/local-supabase.env, mode 600):
# NEXT_PUBLIC_SUPABASE_URL (127.0.0.1/localhost), NEXT_PUBLIC_SUPABASE_ANON_KEY,
# SUPABASE_SERVICE_ROLE_KEY. Every other outbound key is a dummy.
set -eu
ENV_FILE="${INBOX_W1A_LOCAL_ENV:-$HOME/.config/inbox-003-w1a/local-supabase.env}"
[ -r "$ENV_FILE" ] || { echo "inbox-003-w1a: no env file at $ENV_FILE" >&2; exit 1; }
set -a; . "$ENV_FILE"; set +a
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  *@*) echo "inbox-003-w1a: refusing a non-local Supabase" >&2; exit 2 ;;
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "inbox-003-w1a: refusing a non-local Supabase" >&2; exit 2 ;;
esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HOME/.config/inbox-003-w1a"
mkdir -p "$DIR" && chmod 700 "$DIR"
for f in inbox-key cron-secret webhook-secret; do
  [ -s "$DIR/$f" ] || ( umask 077 && openssl rand -base64 32 > "$DIR/$f" )
done
INBOX_ENCRYPTION_KEY="$(cat "$DIR/inbox-key")"
CRON_SECRET="$(cat "$DIR/cron-secret")"
KAPSO_WEBHOOK_SECRET="$(cat "$DIR/webhook-secret")"
export INBOX_ENCRYPTION_KEY CRON_SECRET KAPSO_WEBHOOK_SECRET
export PGPORT="${PGPORT:-56152}"
cd "$ROOT"

case "${1:-run}" in
  seed) exec npx tsx scripts/inbox-003-w1a-seed.ts ;;
  cleanup) exec npx tsx scripts/inbox-003-w1a-seed.ts cleanup ;;
  run|worker) ;;
  *) echo "inbox-003-w1a: unknown command $1" >&2; exit 64 ;;
esac

export WHATSAPP_PROVIDER=fake
for k in GEMINI_API_KEY FLOWFORGE_API_TOKEN LAYOUT_SERVICE_API_KEY STRIPE_SECRET_KEY GCP_PROJECT_ID GCP_QUEUE_NAME; do
  export "$k=inbox-003-w1a-disabled"
done
export KAPSO_API_KEY=inbox-003-w1a-fake-kapso-key INBOX_MEDIA_KAPSO_BASE_URL=http://127.0.0.1:4010 INBOX_MEDIA_AI=off
export STRIPE_MODE=test DEMO_RESTAURANT_ID=00000000-0000-4000-8000-000000000000
PORT="${PORT:-3150}"
export APP_URL="http://localhost:$PORT" NEXT_PUBLIC_APP_URL="http://localhost:$PORT"
unset REDIS_URL SUPABASE_URL 2>/dev/null || true
case "${W1A_REDIS_URL:-}" in
  '') ;;
  redis://127.0.0.1:*) export REDIS_URL="$W1A_REDIS_URL" ;;
  *) echo "inbox-003-w1a: W1A_REDIS_URL must be a local redis://127.0.0.1:<port>" >&2; exit 2 ;;
esac
# tsx sets no NODE_ENV (next dev does); the fake WhatsApp provider requires development.
[ "${1:-run}" = worker ] && NODE_ENV=development exec npx tsx scripts/start-worker.ts
exec npx next dev -p "$PORT"

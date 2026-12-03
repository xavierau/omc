#!/bin/sh
# BOOK-016 walk: `next dev -p 3161` against the ISOLATED local Supabase only (project whatsapp-crm-b16, API 55821,
# DB 55822); every external key a dummy; Stripe faked by fake-stripe.cjs. $1 = locale, $2 = env file.
set -eu
OUT=$(cd "$(dirname "$0")" && pwd)
set -a; . "$2"; set +a
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export KAPSO_API_KEY=walk-fake KAPSO_WEBHOOK_SECRET=walk-fake GEMINI_API_KEY=walk-fake
export GCP_PROJECT_ID=walk-fake GCP_QUEUE_NAME=walk-fake FLOWFORGE_API_TOKEN=walk-fake FLOWFORGE_API_URL=http://127.0.0.1:9
export LAYOUT_SERVICE_URL=http://127.0.0.1:9 LAYOUT_SERVICE_API_KEY=walk-fake
export STRIPE_SECRET_KEY="sk_test_$(printf walkfake%010d 0)" STRIPE_WEBHOOK_SECRET="whsec_walkfake" STRIPE_MODE=test
export STRIPE_CONNECT_CLIENT_ID="ca_$(printf walkfake%010d 0)"
export NEXT_PUBLIC_APP_URL=http://localhost:3161 APP_URL=http://localhost:3161 NEXT_PUBLIC_DEFAULT_LOCALE="$1"
export STRIPE_FAKE_LOG="$OUT/stripe-fake.jsonl"
export NODE_OPTIONS="--require $OUT/fake-stripe.cjs"
cd "$OUT/../../../.."
exec npx next dev -p 3161

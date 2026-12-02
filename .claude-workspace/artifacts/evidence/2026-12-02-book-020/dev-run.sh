#!/bin/sh
# BOOK-020 walk: `next dev -p 3205` against the ISOLATED local Supabase only (project whatsapp-crm-b20, API 55721,
# DB 55722); every external key a dummy (the walk never submits a deposit, so nothing reaches Stripe or Kapso).
# $1 = env file (API_URL, ANON_KEY, SERVICE_ROLE_KEY), $2 = locale (zh-HK | en).
set -eu
set -a; . "$1"; set +a
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export KAPSO_API_KEY=walk-fake KAPSO_WEBHOOK_SECRET=walk-fake GEMINI_API_KEY=walk-fake
export GCP_PROJECT_ID=walk-fake GCP_QUEUE_NAME=walk-fake FLOWFORGE_API_TOKEN=walk-fake FLOWFORGE_API_URL=http://127.0.0.1:9
export LAYOUT_SERVICE_URL=http://127.0.0.1:9 LAYOUT_SERVICE_API_KEY=walk-fake
export STRIPE_SECRET_KEY="sk_test_$(printf walkfake%010d 0)" STRIPE_WEBHOOK_SECRET="whsec_walkfake" STRIPE_MODE=test DEPOSITS_ENABLED=all
export NEXT_PUBLIC_APP_URL=http://localhost:3205 APP_URL=http://localhost:3205 NEXT_PUBLIC_DEFAULT_LOCALE="${2:-zh-HK}"
cd "$(dirname "$0")/../../../.."
exec npx next dev -p 3205

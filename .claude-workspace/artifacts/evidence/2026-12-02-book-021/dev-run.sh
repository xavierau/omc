#!/bin/sh
# BOOK-021 walk: `next dev -p 3211` against the ISOLATED local Supabase only (project whatsapp-crm-b21, API 55821,
# DB 55822); every external key a dummy (nothing reaches Stripe: the walk only reads Settings and /b).
# $1 = env file (API_URL, ANON_KEY, SERVICE_ROLE_KEY), $2 = DEPOSITS_ENABLED value ('-' = unset), $3 = locale.
set -eu
set -a; . "$1"; set +a
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export KAPSO_API_KEY=walk-fake KAPSO_WEBHOOK_SECRET=walk-fake GEMINI_API_KEY=walk-fake
export GCP_PROJECT_ID=walk-fake GCP_QUEUE_NAME=walk-fake FLOWFORGE_API_TOKEN=walk-fake FLOWFORGE_API_URL=http://127.0.0.1:9
export LAYOUT_SERVICE_URL=http://127.0.0.1:9 LAYOUT_SERVICE_API_KEY=walk-fake
export STRIPE_SECRET_KEY="sk_test_$(printf walkfake%010d 0)" STRIPE_WEBHOOK_SECRET="whsec_walkfake" STRIPE_MODE=test
export NEXT_PUBLIC_APP_URL=http://localhost:3211 APP_URL=http://localhost:3211 NEXT_PUBLIC_DEFAULT_LOCALE="${3:-zh-HK}"
if [ "$2" = "-" ]; then unset DEPOSITS_ENABLED; else export DEPOSITS_ENABLED="$2"; fi
cd "$(dirname "$0")/../../../.."
exec npx next dev -p 3211

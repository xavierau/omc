---
id: artifacts/2026-12-02-book-016-link-existing-stripe-impl
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-016, specs/2026-12-02-book-016-link-existing-stripe, threats/2026-12-02-book-016-link-existing-stripe, reviews/2026-12-02-book-016-code-review, artifacts/2026-12-02-book-016-handoff]
---
# BOOK-016 implementation: Link my existing Stripe account

PR https://github.com/xavierau/omc/pull/250 (into develop). Stage POC; payments + auth path, so R71–R75 tests and /code-review were run.

## Flow
1. Admin presses **Link my existing Stripe account** → `POST /api/dashboard/settings/payments/link` (admin guard; restaurant + user from the session). `startPaymentLink` refuses when the account is already active, stores a fresh state (32 random bytes, by SHA-256, 10 min, bound to user + restaurant) in `payment_link_states` (migration 100), and answers the provider URL.
2. Stripe (`connect.stripe.com/oauth/authorize`, `scope=read_write`, our `state`, `redirect_uri` = `/api/dashboard/settings/payments/link/return`) shows sign-in/approve.
3. Return `GET …/link/return?code&state[&error]` (admin guard). `completePaymentLink`: consume the state (one conditional UPDATE) → refuse unless same user, same restaurant, unexpired → cancelled/failed when `error` or no code → never switch an active account → trade the code once (`oauth/token`, only `stripe_user_id` kept) → refuse an account another restaurant holds → read its status → refuse anything but HKD → store (new row, or replace this restaurant's non-active row) → status via `accountUpdateFrom` → `admin_audit_logs` row → 303 to `/dashboard/setup/bookings?payments=<outcome>`. Any traded account not kept is deauthorized unless a live row holds it.
4. Settings reads the marker once and shows the status chip plus "Stripe account linked" or the matching error line.

Outcomes: `linked`, `link_cancelled`, `link_failed`, `link_expired`, `link_currency`, `link_taken`, `link_active`.

## Files
- Domain: `src/domain/ports/payment-gateway.ts` (3 methods), `src/domain/ports/payment-link.ts`, `src/domain/services/payment-link-state.ts`, `src/domain/ports/booking-deposit.ts` (`replaceUnlessActive`).
- Application: `src/application/payments/link-payment-account.ts`, `payment-deps.ts` (`linkPaymentAccountDeps`).
- Infrastructure: `src/infrastructure/payments/stripe/stripe-gateway.ts` + `stripe-config.ts` (`STRIPE_CONNECT_CLIENT_ID`, optional), `test/test-gateway.ts`, `test/memory-account-store.ts`, `test/memory-link-store.ts`, `payment-logger.ts` (redacts `ac_`/`rt_`), `supabase/repositories/payment-link-repository.ts`, `merchant-payment-account-store.ts`.
- Routes: `src/app/api/dashboard/settings/payments/link/route.ts`, `link/return/route.ts`.
- UI: `src/hooks/use-payment-account.ts`, `src/components/dashboard/booking-settings/payments-block.tsx`, `src/messages/{en,zh-HK}.json`.
- `supabase/migrations/100_payment_link_states.sql`, `.env.example`, `deploy/README.md`.

## Tests
`book016-link-account.test.ts` (use case, 36), `book016-link.route.test.ts` (11), `stripe-link.test.ts` (10), `book016-link-ui.test.tsx` (16), `book016-link-schema-contract.test.ts` (5), `book016-link-postgrest.db.test.ts` (5, real PostgREST, opt-in `RUN_DB_TESTS=1`).

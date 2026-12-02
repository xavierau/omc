---
id: artifacts/evidence/2026-12-02-book-021/walk-log
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-021-deposits-release-switch, artifacts/2026-12-02-book-021-handoff]
---
# BOOK-021 local walk (2026-12-02): DEPOSITS_ENABLED unset / =<id> / =all

## Environment
- **Tree and server:** `whatsapp-crm--book-021`, branch `feature/book-021-deposits-switch` at `b7406b0d`. `next dev -p 3211` via `dev-run.sh <env> <DEPOSITS_ENABLED|-> zh-HK`, restarted for each value (the switch is read once at start-up). Every external key is a dummy, and nothing calls Stripe (Settings and /b only read the DB).
- **Database:** an isolated local Supabase, project `whatsapp-crm-b21`. Its config is a scratch copy outside the repo, with ports 558xx: API 55821, DB 55822. Fresh volume, migrations 001..100 applied by the CLI, the BOOK-009 exclusions. The grants are local only (seed), never a migration. The peer stacks `-b22` and `-w4` were not touched.
- **Seed:** `seed-walk.sh` + `seed-walk.sql`, fake data only. "Walk Switch Kitchen" `21212121-2121-4121-8121-212121212121` is in Simple mode with a deposit rule ON (HK$100 per guest from 2) and an ACTIVE fake Stripe account `acct_1WalkDeposit21`. So DEPOSITS_ENABLED is the only thing that changes between runs. The admin is walk-book021@example.test, and there is one chat /b link per run.
- **Driver:** `walk.mjs`, raw CDP with headless Chromium. It runs the ui-layout-audit on every shot, at 1280x900 and 390x844 DPR 2, in zh-HK.

## Result
| run | value | expect | checks | console errors | blocking audit |
|---|---|---|---|---|---|
| `walk-unset.log` | unset | today's production UI | 9/9 PASS | 0 | 0 |
| `walk-listed.log` | the restaurant's id | develop deposit UI | 7/7 PASS | 0 | 0 |
| `walk-all.log` | `all` | develop deposit UI | 7/7 PASS | 0 | 0 |

The warnings are pre-existing elements (settings nav rows, small checkboxes): 3 per 1280 Settings shot, 11 per 390 Settings shot, and 1 on /b with the deposit line.

| screen | unset (off) | id / all (on) |
|---|---|---|
| `01-settings-booking-*` | No 收款 Payments block, no 訂金 Deposit block. The message list has the six messages of today, without 訂金付款要求. The section has no 訂金 / Deposit / Stripe / "disabled" wording. | Payments (已啟用) and the Deposit rule with its fields and diner line; the message list includes 訂金付款要求. |
| `02-booking-page-*` | The /b form as in production: no deposit terms, no deposit line, plain 提交訂座要求, no Stripe sentence. | Deposit terms, "訂金 HK$200 …", the button 支付訂金 HK$200 並送出, and the Stripe processing sentence. |

Probes (`probes-unset.log`, `probes-listed.log`):
- Unset, with no `booking_deposits` rows: `GET /p/<token>` 404 (no-store) and `POST /api/webhooks/payments/stripe` 404.
- Restaurant id listed: `/p` answers again (the neutral not-valid page for an unknown token), and the webhook reaches its signature check (400).

## Not walked
- **Agent paths:** the AI agent's tool text and the PAP documents. There is no model or inbound WhatsApp locally, so these are covered by the entry-point tests.
- **Payments routes as an off admin:** the 404s are covered by route tests.
- **Money in flight while off:** webhook, sweep and staff actions. Covered by route and use-case tests over the test adapter; no real Stripe.
- **Other views:** en locale, and the staff bookings page (the staff create "Require deposit" is covered by a route test).

---
id: artifacts/2026-12-02-book-021-deposits-switch-impl
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-021, specs/2026-12-02-book-021-deposits-release-switch, threats/2026-12-02-book-021-deposits-release-switch, plans/2026-12-02-book-021-deposits-release-switch, reviews/2026-12-02-book-021-code-review, artifacts/evidence/2026-12-02-book-021/walk-log]
---
# BOOK-021 implementation: DEPOSITS_ENABLED release switch

- **Stage:** POC.
- **Branch:** `feature/book-021-deposits-switch`, started on 72a92774 (BOOK-016 head). origin/develop (BOOK-016 #250, BOOK-018 #251, BOOK-019 #252/#253, each squashed) is merged in at d7931a0c (main ruling 2026-12-02), so the PR diff against develop is BOOK-021 only.
- **PR:** https://github.com/xavierau/omc/pull/254 into develop.

## Design (decide_yourself)
- **Resolver.** The pure parse is `src/domain/value-objects/deposits-switch.ts` (`parseDepositsSwitch`, `switchAllows`, `switchAllowsAny`). The env read is `src/infrastructure/config/deposits-switch.ts`, which runs at module load. Its exports are `depositsEnabledFor(id)` and `depositsEnabledAnywhere()`.
- **R77 guard.** The repo has no `server-only` package, and adding one is outside files_allowed. The repo's equivalent guard is a test: no `NEXT_PUBLIC_DEPOSITS` anywhere in src, and no `'use client'` module imports the resolver.
- **The one decision point.** `depositGatedAccounts` in `src/application/payments/deposits-release.ts` wraps the channels' `MerchantPaymentAccountReader`. It is wired once in `payment-deps.ts` as `depositChannelPorts.accounts` and in `bookingPageDepositDeps`. Every channel already treats "no chargeable account" as "no deposit" (BOOK-014 AC-4), so an off restaurant gets today's path, and no channel code changed.
- **Non-final check.** `hasNonFinalDeposit()` in `booking-deposit-repository.ts` is one `select id … status in (…) limit 1`. `NON_FINAL_DEPOSIT_STATUSES` is derived from `DEPOSIT_TRANSITIONS`: every status with an outgoing move, so all but kept and refunded_elsewhere. `depositSurfaceOpen` fails open on a read error. It is not index-backed: there is no status index and no migration was allowed. `limit 1` stops at the first in-flight row.

## Entry points (BOOK-014 Integration Map) and their proof
| Entry point | Gate | Test |
|---|---|---|
| /b deposit line | gated reader | `application/payments/__tests__/booking-page-deposit.test.ts` (BOOK-021) |
| /b submit | gated reader | `application/booking/__tests__/submit-booking-deposit.test.ts` (BOOK-021): pending + received, no provider call |
| AI agent propose / create | gated reader | `application/agent/__tests__/agent-booking-deposit.test.ts` (BOOK-021): pending, no deposit word |
| AI agent tool description / prompt | `depositsEnabledFor` in the worker deps → `declarationsFor(..., deposits)` | the same file plus `agent-skills-worker.test.ts` (BOOK-021) |
| PAP create (collection statement) | gated reader | `agent-booking-create-statement.test.ts` (BOOK-021) |
| PAP verify / status | gated reader | `application/booking/__tests__/agent-booking-deposit.test.ts` (BOOK-021): pending, status without deposit fields |
| PAP OpenAPI and poppy.json | gated reader | `app/api/poppy/__tests__/agent-booking-deposit-routes.test.ts` (BOOK-021): byte-equal to the pre-BOOK-014 documents |
| Staff create and Require deposit | gated reader (create + deposit-rule route) | `app/api/dashboard/bookings/__tests__/bookings-deposit.test.ts` (BOOK-021): confirmed, no deposit_request |
| Settings → Booking UI | `deposits` prop from `groups.tsx`; `DepositSettings` reads the payment account only when rendered | `booking-settings-deposit-ui.test.tsx` (BOOK-021) |
| Settings messages (deposit request) | `booking-template-deps.ts` (`listed`, no app URL to provisioning) | `book021-template-visibility.test.ts`, `booking-template-statuses-ui.test.tsx` |
| Settings PUT | `withoutDepositFields`, `shownConfig` | `booking-deposit-settings.route.test.ts` (BOOK-021) |
| Payments routes (status, connect, link, link/return) | `depositsEnabledFor` → 404 | `payments.route.test.ts`, `book016-link.route.test.ts` (BOOK-021) |
| `/p/[token]` | `paymentsSurfaceOpen` → 404 | `app/p/[token]/__tests__/route.test.ts` (BOOK-021) |
| Stripe webhook | `paymentsSurfaceOpen` → 404 before the secret check | `app/api/webhooks/payments/stripe/__tests__/route.test.ts` (BOOK-021) |
| Composition wiring | every root uses `depositChannelPorts.accounts`; money in flight does not | `application/payments/__tests__/book021-deposits-release.test.ts` |

## Acceptance
- **AC-1:** `src/domain/value-objects/__tests__/deposits-switch.test.ts`, 22 tests.
  - Undefined, `''`, `'ON'`, `'yes'`, `' , '`, `'all,x'` and `'ALL'` all give off.
  - `all` is on for any id; a list is on only for the listed ids.
  - There is one fixed warning text that names the variable and never the value.
  - The value is read once at load (it does not change after `stubEnv`).
  - The R77 grep.
- **AC-2:** the entry-point table above, one test per entry point.
- **AC-3:**
  - The webhook returns 404 when off everywhere with nothing in flight, even with the secret unset.
  - `/p` returns 404 with the security headers, and the link is not looked up.
  - The payments routes return 404 for an off restaurant.
  - Probed live: `probes-unset.log`.
- **AC-4:**
  - The webhook processes `checkout.session.completed` and `charge.refunded` with the switch off and a deposit in flight, and `/p` serves.
  - Staff Refund / Keep / Retry / Copy link work after the switch-off (`bookings-deposit.test.ts`), as does Refunded another way (`bookings-deposit-refunded-elsewhere.test.ts`).
  - BOOK-018's "Deposits to refund by hand" list still lists a late payment and closes it after the switch-off (`bookings-hand-refunds.test.ts`, BOOK-021 block). `handRefundDeps` never reads the gated reader (wiring test).
  - The late-payment sweep and the expiry use `expireDepositsDeps` / `redriveRefundsDeps`, which never read the gated reader (wiring test). The cron route test is unchanged and green.
- **AC-5:** `artifacts/evidence/2026-12-02-book-021/walk-log.md`, 23/23 checks at 1280 and 390 for unset, the id and all.
- **AC-6:**
  - `.env.example` has the `DEPOSITS_ENABLED=off` block with its values and the restart note.
  - `deploy/README.md` has its row in the env table.
  - The kanban has a BOOK-021 entry in Review with workspace_artifacts and PR #254.
- **AC-7:** `reviews/2026-12-02-book-021-code-review.md`.
- **Gate:** `tsc --noEmit` exit 0; full vitest 790 files / 9389 tests passed. Both ran once under the heavy lock after the review fixes. After the develop merge: touched test files 22/22 (263 tests) and `tsc --noEmit` exit 0 (`evidence/.../tsc-merge.log`).

## Decisions for the owner
1. **What "in flight" means for the 404 on `/p` and the webhook.** It is everything except kept and refunded_elsewhere, so after a pilot these routes stay reachable. Alternative: count paid, lapsed and refunded only for N days after their last change. That allows a 404 after a pilot ends, at the risk of missing a late Stripe event (a dashboard refund or a refund failure). Recommendation: keep it as is.
2. **Account events while the gate is closed.** They get the 404 too (fixed item). If a restaurant deauthorizes during that time, the DB keeps the account active. Turning the switch back on then gives the diner the existing `payment_unavailable` answer, with nothing held or charged, until an admin opens Settings → Payments.

## Not handled / notes
- **Deposit badges with a final status** (refunded, kept) still show on an off restaurant's old bookings. They are data-driven and unchanged; the spec only requires in-flight badges to stay.
- **A proposal stored by the AI agent before a restart that turned the switch off.** It is re-proposed with "no deposit is needed now: tell the diner" (existing W6-fix F5 path). The agent mentions the deposit once, only in that cross-restart window.
- **R59 tool guard.** If the model sends a payment-named argument, the refusal note still says "Deposits and payments are set by the restaurant". That is a security refusal, not an offer, so it is kept.
- **BOOK-018's hand-refund code:** not changed. It reads deposits directly (no account reader), so it ignores the switch; tested after the develop merge.

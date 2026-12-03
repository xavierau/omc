---
id: reviews/2026-11-29-book-014-w6cd-refund-review
type: review
author: verifier
mode: re-review
created: 2026-11-29
status: active
supersedes: null
item: BOOK-014-W6cd-review
range: eccc548c59f90a4d0f5d7bfbb314c1913afc5385..7a52effbb400ae4bc0d898b498bf66d48ff6c655
tree: /Users/xavierau/Code/js/whatsapp-crm--book-014-core
refs: [artifacts/2026-11-28-book-014-w6c-handoff, artifacts/2026-11-29-book-014-w6d-handoff, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-27-book-014-booking-deposits]
---

# Code Review: BOOK-014 W6c + W6d refund state (money path, PR #237)

## Summary

Scope: the refund-state changes in the range (097 attempt `provider_status`, the derivation helper, finish/adopt RPCs; `issue-refund.ts`, `handle-payment-event.ts`, `deposit-decisions.ts`, `redrive-stalled-refunds.ts`; the Stripe adapter; the fake ledger and the test gateway; the existing tests that were changed).
The tree was clean at HEAD = 7a52effb. The five refund test files in the range pass locally (75/75: `w6d-r2-no-duplicate-refund`, `w6d-refund-provider-state`, `w6c-refund-reversal`, `refund-redrive`, `stripe-gateway`). I did not re-run the full gate; the W6d handoff records it green.

Most of the design holds:
- the attempt CAS (unknown/pending → any, succeeded → failed only, failed terminal);
- the deposit derived from its attempts;
- webhooks settled from `getRefundStatus`;
- lock order (the deposit row only);
- grants;
- the Stripe-Account header on every new call;
- status mapping, including `canceled` and `requires_action`;
- the payment boundary;
- the fake matching the SQL.

I found three important findings. Each is a concrete sequence that ends with a deposit in a wrong money state that staff can't see. One nit has a severe end state but a low-likelihood trigger. One nit is test fidelity. None of them double-refunds through the app: every create is preceded by a list, and Retry needs every attempt to be failed.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

### I-1. Any `listRefunds` error leaves the deposit `refund_pending` forever, including a definitive refusal (disconnected account). The spec says staff see *Refund failed*.

- **Where:** `src/application/payments/issue-refund.ts:59-65`. Every list error returns the deposit unchanged: the attempt stays `unknown`, nothing is created and nothing is settled.
- **Sequence:**
  1. A restaurant disconnects its Stripe account (`account.application.deauthorized`) while it still holds a paid deposit.
  2. Staff press Refund (or Decline). `begin_booking_deposit_refund` moves the deposit to `refund_pending`, attempt 1 `unknown`.
  3. `listRefunds` on the connected account gets a StripePermissionError, which `codeFor` maps to `rejected` (or `not_found`).
  4. `issueRefundOnce` returns the deposit unchanged, so the route answers 200 with `refund_pending`.
  5. Every cron run, `stalled_booking_deposit_refunds` picks the row (refund_pending, refund_ref NULL, older than 10 min). The list fails again with the same result, with no cap and no end.
- **Wrong end state:** the deposit shows *refund pending* indefinitely. The diner is never refunded and no Retry or *Refund failed* state ever appears. This contradicts spec "Explicitly Not Handled": "Disconnecting a Stripe account with deposits still held: refunds for those go through the restaurant's Stripe dashboard; our Refund action shows *Refund failed*." Before this range, `refunds.create` was refused, so the deposit went to `refund_failed` and staff could see it.
- **The fixed rules** keep only `unavailable` as unknown. A definitive refusal of the read (`rejected` / `not_found`) is not "no answer".
- **Fix:** treat the list error like the create error. `unavailable` → stay unknown. Any other code → `fail(code)` (attempt failed, deposit `refund_failed`). This is safe against duplicates because every later Retry or late-refund retry lists again before it creates.
- **Covered by a test in the range?** No. The only list-failure test is `w6d-r2-no-duplicate-refund.test.ts:147` (`failNext('listRefunds', 'unavailable')`).

### I-2. A replayed idempotent create settles a refund that the provider already reported failed as `refunded`. This breaks the fixed rule "a provider-failed ref never settles refunded in any status".

- **Where:** `issue-refund.ts:66` and `:75-106`, and 097 `finish_booking_deposit_refund` (the `p_attempt` path, line 926 onward).
  - Failed refunds in the list are neither passed to adopt nor remembered.
  - The create result's status is trusted.
  - The `p_attempt` path has no "already failed at the provider" guard. The `deposit_events` guard at :942 covers only the webhook path.
- **Sequence** (each step is documented Stripe behaviour):
  1. Staff Decline. Attempt 1 calls `refunds.create` with key `refund:<id>:1`. Stripe creates R1 with `status: succeeded`, but the response is lost (timeout → `unavailable`). The attempt stays `unknown` and `refund_ref` stays NULL. This is correct so far.
  2. R1 fails at the bank (closed card; W6c saw `refund.failed` minutes after success). Its `refund.updated` and `refund.failed` webhooks arrive. R1 isn't recorded and the deposit is `refund_pending`, so both get `retry_later` (503).
  3. After 10 min or more, the stalled sweep calls `issueRefund`. `listRefunds` returns `[R1 failed]`. Nothing is non-failed, so it calls `refunds.create` with the same key inside Stripe's 24 h window. Stripe replays the original cached response: R1 with `status: succeeded`.
  4. `recordRefundRef(R1)` notes R1 on attempt 1 → `pending`. `finishRefund(attempt 1, refunded, R1)` → `succeeded`, so the deposit is `refunded` with a `refund_succeeded` event.
- **Wrong end state:** the deposit shows *Refunded* while the money did not go back. It corrects itself only when Stripe next redelivers one of R1's webhooks (retries for up to 3 days with backoff). It then reads `failed` from `getRefundStatus`, goes succeeded → failed, and the deposit moves to `refund_failed`. Until then the staff screen says refunded.
- **Likelihood:** low. It needs a timeout, a provider failure before the first re-drive, and the replay inside 24 h.
- **Fix** (any one of these):
  - (a) pass the listed refunds, failed ones included, to the store before creating, so a failed ref is recorded or remembered and `finish` refuses `refunded` for it;
  - (b) after a create whose returned ref was in the listed failed set, settle `refund_failed`;
  - (c) never settle from the create response: record the ref, then settle from `getRefundStatus`.
- **Covered by a test in the range?** No. It is also hidden by the test gateway (N-2).

### I-3. A partial refund made in the Stripe dashboard is adopted as the full refund, so the deposit ends `refunded`.

- **Where:**
  - `issue-refund.ts:66-71`: `existing.some((r) => r.status !== 'failed')` → adopt;
  - 097 `adopt_booking_deposit_provider_refunds` (:1005-1008), which records an unrecorded pending/succeeded refund on the current attempt;
  - `ProviderRefund` (`src/domain/ports/payment-gateway.ts`), which carries no amount.
- **Sequence:**
  1. A deposit of HK$400 is paid.
  2. Restaurant staff refund HK$100 in the Stripe dashboard. `charge.refunded` arrives with `fullyRefunded: false`, and `onPaymentRefunded` deliberately ignores it, so the deposit stays `paid` (F7, `handle-payment-event.ts:250-252`).
  3. Later, staff press Refund or Decline in the app. `listRefunds` returns `[R_dash succeeded]`. Adopt records R_dash on attempt 1 as `succeeded`, so the deposit is `refunded` with a `refund_succeeded` event and no `refunds.create`.
  4. The same happens with a pending partial refund: the deposit goes `refund_pending`, then `refunded` on its webhook.
- **Wrong end state:** *Refunded*, but the diner got HK$100 of HK$400. Staff have no signal. Before this range, the full-amount create was refused by Stripe (over the remaining amount), so the deposit went to `refund_failed` and staff could see it. The W6-fix F7 path explicitly refuses to treat a partial dashboard refund as refunded; adopt undoes that guard. In-app partial refunds are out of scope (spec Out), but a dashboard partial refund can happen and was handled before.
- **Fix:** carry `amount` on `ProviderRefund`. Adopt as the deposit's refund only when the non-failed refunds sum to the deposit amount. Otherwise create nothing and fail the attempt with a visible code, or create the remainder; that choice belongs to the owner.
- **Covered by a test in the range?** No. `w6-fix-refund-states.test.ts:260` covers only the `charge.refunded` partial path on a `paid` deposit, not the Refund press after it.

## 🟢 Minor (Optional)

### N-1. An app-side `failed` (a refusal with no refund id) is terminal, so a refund that the provider then returns for that same attempt can never settle. Severe end state, low-likelihood trigger.

- **Where:**
  - 097 `booking_deposit_set_attempt_status:804` (failed terminal);
  - `issue-refund.ts:50-54` and `:88` (`fail(code)` writes `provider_status = failed` without the provider saying so);
  - adopt :1004 (CAS refuses `failed → succeeded`).
- **Sequence:**
  1. Two same-attempt `issueRefund` calls overlap, for example two overlapping invocations of `/api/cron/booking-reminders`. `listStalledRefunds` is read-only and the route has no run lock. Both list `[]` and both call create with the same key.
  2. The second gets Stripe 409 `idempotency_key_in_use` (after the SDK's one retry), which maps to `rejected`. `fail` marks attempt 1 `failed` (no ref yet) and the deposit `refund_failed`.
  3. The first call returns R1 succeeded. `recordRefundRef` notes R1 on attempt 1, but `pending` and then `succeeded` are refused (failed is terminal).
  4. R1's webhook → `finish` refuses too.
  5. Retry or the late sweep → attempt 2 → list `[R1 succeeded]`. R1 is recorded on attempt 1 (CAS refuses), attempt 2 has no ref → `failed`, the deposit stays `refund_failed`, and Retry answers 409 for good.
- **End state:** permanently *Refund failed* although the money was refunded. With the owner's pending "refund another way" decision (F-W6d-1), staff could pay the diner a second time outside Stripe.
- **Before the range,** the success webhook could still move `refund_failed → refunded`.
- **Likelihood:** low (needs concurrent same-attempt calls).
- **Fix options:**
  - only a provider-reported status may write `failed`; app-side refusals with no ref need a separate marker that adopt and `record` may overwrite;
  - or let adopt or `record` lift an app-side `failed` that has `refund_ref IS NULL`;
  - plus a run lock on the sweep.
- **Covered by a test in the range?** No.

### N-2. The test gateway's idempotent replay returns the refund's current status, but Stripe replays the original response.

- **Where:** `src/infrastructure/payments/test/test-gateway.ts:186-190` (`return { refundRef: r.id, status: r.status }`).
- **Effect:** this hides I-2. In the fake, a replay after the failure answers `failed`. Stripe answers what it said first (`succeeded` / `pending`). Store the first result per key and return that.

### Changed or replaced existing tests (W6d scope_drift)

- `bookings-deposit.test.ts` "the provider refuses…" now uses `failNext('refund')`, which defaults to `unavailable`.
  - Lost: the route-level case where the provider refuses (`rejected`) a decline refund, the deposit goes `refund_failed`, and the message still says it will be refunded. That case is still reachable.
  - `rejected` is still covered at the use-case level: `w6-fix-refund-states.test.ts:55/116/159/174` and `refund-redrive.test.ts:68`.
  - Nit.
- The refund-redrive "re-drive whose call fails ends refund_failed and is not swept again" test now tests only `unavailable`. A `rejected` re-drive ending `refund_failed` is still reachable. It is covered indirectly by the 1a test (`rejected` + finishRefund throws), but not as "ends refund_failed, not swept again". Nit.
- The older-attempt replacements (r3 point 3): I agree those sequences can't happen any more, since `begin` from `refund_failed` needs every attempt failed and the derivation enforces that. No loss.

## ✅ Strengths

- One code path for every deposit move (`booking_deposit_settle_from_attempts`), with a matching CAS UPDATE on `status`, under the single deposit-row lock everywhere. The fake mirrors it line for line: set-status, note-ref, settle, the adopt order and the "current attempt with no ref → failed" step all match.
- Webhooks no longer trust the payload. Errors from `getRefundStatus` are 503, so the claim is released.
- An unrecorded id on a non-pending deposit isn't looked up at the provider.
- Internal helpers are SECURITY INVOKER with no grant. The RPCs are REVOKEd from PUBLIC, anon and authenticated, and GRANTed only to service_role.
- `listRefunds` fails closed on `has_more`. Error text never carries Stripe free text (R64).

## Open Questions

- I-3: when partial refunds already exist at the provider, should the app refund the remainder, or stop with a visible state that sends staff to the dashboard?
- I-1: should a definitive list refusal show the same *Refund failed* as a definitive create refusal? The spec says yes for a disconnected account.

## Verdict: CONDITIONAL

AC-2 verdict line: **FAIL**. Important findings:
- I-1: a list refusal leaves the deposit `refund_pending` forever, with no *Refund failed*.
- I-2: an idempotent replay after the provider failed the refund settles `refunded`.
- I-3: a partial dashboard refund is adopted, so the deposit shows `refunded`.

# 2026-11-29 BOOK-014: refund review fixes (W6e)

Review: `.claude-workspace/reviews/2026-11-29-book-014-w6cd-refund-review.md` (PR #237, W6c + W6d). Three important findings and two nits. Each one could leave a deposit in a wrong money state that staff can't see.

## Problems

- **I-1.** Any `listRefunds` error left the attempt `unknown`, so the deposit stayed `refund_pending`. That held even for a definitive refusal such as a disconnected Stripe account. The stalled sweep then picked the row up on every run, without end, and staff never saw *Refund failed*.
- **I-2.** `issueRefundOnce` settled on the status that `refunds.create` returned. Stripe replays the original response for a repeated idempotency key. Sequence:
  1. A timeout hid R1, which had succeeded.
  2. R1 then failed at the bank.
  3. The re-drive listed `[R1 failed]` and created again with the same key.
  4. Stripe replayed `succeeded`, so the deposit showed *Refunded* while the money had not gone back.
- **I-3.** A partial refund made in the Stripe dashboard was adopted as the deposit's full refund. `ProviderRefund` carried no amount, and adopt took any pending or succeeded refund.
- **N-1.** An idempotency conflict could be read as a refusal (`rejected`), which fails the attempt for good.
- **N-2.** The test gateway replayed a refund's *current* status for a repeated key, so I-2 could not be reproduced in tests.

## Root causes

- I-1: the list's error handling kept the attempt unknown for every code. The create path already separated `unavailable` from a definitive refusal.
- I-2: the status in the call's response was treated as the provider's current truth. Webhooks already settle from `getRefundStatus` (W6d), but the call path did not.
- I-3: the "provider already has a live refund" rule ignored amounts.
- N-1:
  - With stripe-node 23.1.0, a 409 already becomes `StripeAPIError`, which maps to `unavailable`. The reviewer's 409 sequence does not reproduce on this SDK.
  - `StripeIdempotencyError` (type `idempotency_error`, HTTP 400) did map to `rejected`.
- N-2: the fake stored only the refund id per key, not the first answer.

## Fix

- **I-1** (`src/application/payments/issue-refund.ts`): a list error with code `unavailable` stays unknown. Any other code goes through `fail(code)`, so the deposit ends `refund_failed`.
- **I-2** (`issue-refund.ts`):
  - After `refund()` returns an id, the id is recorded (the attempt is now pending) and the status is read with `getRefundStatus`.
  - If the id is one the list just reported failed, the attempt is failed whatever the call answered.
  - If the status read errors, the attempt stays pending with its id, and the webhook settles it.
- **I-3**:
  - `ProviderRefund.amount: Money`. The Stripe adapter maps `refund.amount` and `refund.currency`, and the test gateway maps its stored amount.
  - Adopt happens only when the pending + succeeded total in the deposit's currency is at least the deposit amount. Otherwise nothing is created, `deposit.partial_refund_outside_app` is logged at warn with `{ depositId, refundedMinor }`, and the attempt fails.
  - 097 `adopt_booking_deposit_provider_refunds` enforces the same rule. It validates `amount_minor` and `currency` on every entry and raises `22023 partial total` without changing anything. The fake mirrors this.
- **N-1** (`stripe-gateway.ts` `codeFor`): `StripeIdempotencyError`, or a 409 whose code is `idempotency_key_in_use` or `lock_timeout`, becomes `unavailable`. This is explicit, so a future SDK can't move it to `rejected`.
- **N-2** (`test-gateway.ts`): the first answer per refund key is stored and replayed.
- Lost route-level coverage restored: a decline where the provider rejects the refund call ends `refund_failed`, the message still says the deposit will be refunded, and the stalled sweep does not pick it up.

## Prevention

- Treat a provider call's response as a claim about the moment it was first made, never as current state. An idempotent replay can be stale.
- Only "no answer" is unknown. Every definitive refusal must reach a state staff can see.
- "The provider already has a refund" is a statement about money, so compare amounts, not just existence.
- A test double for an idempotent API must replay the original response. Otherwise it hides exactly these bugs.

## W6f: re-review findings (reviews/2026-11-29-book-014-w6e-rereview)

### Problem

- **I-4.** The W6e rule adopted a refund total that was split over several dashboard refunds. Adopt records only one refund per attempt, so with R_a HK$250 + R_b HK$150 on a HK$400 deposit, R_a was recorded and R_b nowhere. When R_b later failed at the bank, its webhook named an id we had never recorded, so nothing changed: the deposit stayed *Refunded* while the diner got HK$250.
- **M-1.** The `CONFLICT_CODES` 409 mapping in `stripe-gateway.ts` was dead. In stripe-node 23.1.0 a 409 is already a `StripeAPIError`, which maps to `unavailable`, and its three tests passed with or without it.
- **F2.** An attempt answered `pending` (or whose status read after the create got no answer) has its refund id recorded. The stalled sweep only picks rows with no id, so that refund settled only if `refund.updated` arrived, and Stripe does not guarantee that event.

### Root causes

- I-4: the check summed amounts, but the attempt model holds one refund per attempt. A total that needs two refunds cannot be represented, so a failure of the second part has nowhere to land.
- F2: the sweep's listing filtered `refund_ref IS NULL`, so it never looked at refunds that had an id.

### Fix

- **I-4** (`issue-refund.ts`, 097 `adopt_booking_deposit_provider_refunds`, `fake-booking-deposit.ts`): adopt only when exactly one non-failed refund, in the deposit's currency, covers at least the deposit amount. Any other mix fails the attempt (`refund_failed`) and logs `deposit.partial_refund_outside_app` `{ depositId, refundedMinor, refunds }`. The RPC raises `22023 partial total X of Y (N live refunds)` and changes nothing.
- **M-1**: the 409 mapping and its three tests are removed. `StripeIdempotencyError` → `unavailable` stays.
- **F2** (`redrive-stalled-refunds.ts`, new 097 `pending_booking_deposit_refunds` + partial index): every 5-minute run also lists refund attempts of `refund_pending` deposits whose provider status is `pending`, with an id, unchanged for over 15 minutes (database clock). For each it reads `getRefundStatus` and settles through `finishRefund` with no attempt, the id, and actor provider, the same path as the refund webhook. It never creates a refund. Still pending, or a read with no answer, leaves the row for the next run.

### Prevention

- A rule about money has to fit the state model that records it. If the model holds one refund per attempt, a rule that accepts two refunds silently drops one.
- Every refund that can still change at the provider needs a poller, not only a webhook. A webhook is a hint to look sooner, not the only way a state gets updated.

# 2026-11-29 BOOK-014: a late "succeeded" for a failed refund could mark a deposit refunded after staff Retry

## Problem
W6c left one open risk, and the owner rejected accepting it (2026-11-29). Stripe sends `refund.updated`
(status succeeded) and `refund.failed` for the same refund 2 to 4 s apart, in no guaranteed order. If
`refund.failed` lands first, the deposit goes `refund_failed`. Then staff press Retry, and the deposit is
`refund_pending` at attempt 2. If the late `refund.updated` (succeeded) for attempt 1's refund arrives now, the
older-attempt rule settles the deposit `refunded`. Staff see 已退款 and the diner was never paid: the money is
silently lost again.

## Root cause
1. **The handler trusted the payload.** `onRefundEvent` took the outcome from the event type
   (`refund_succeeded` -> refunded). A Stripe event is a snapshot of the refund when the event was created,
   not its state now.
2. **The W6c ordering guard covered one status only.** In `finish_booking_deposit_refund` (097), "an id the
   provider reported failed never settles refunded" applied only while the deposit was `refund_failed`. After
   Retry, the deposit is `refund_pending`, so the older-attempt edge ("an older attempt's success is money
   back") let the failed id through.

## Fix
- New port method `PaymentGatewayPort.getRefundStatus({ accountRef, refundRef })` returns
  `'succeeded' | 'pending' | 'failed'`.
  - Stripe adapter: `refunds.retrieve` on the connected account (`Stripe-Account`); failed and canceled map to
    failed, succeeded to succeeded, anything else to pending.
  - Test adapter: reads its own refund store.
- `onRefundEvent`:
  - It runs after the account match and the F4 check. A refund id never recorded on a deposit that is not
    `refund_pending` settles nothing, as before, so the provider is not asked.
  - It then asks the provider for the refund's current status and settles on that. The payload's type only
    routes the event.
  - `pending` -> `ignored`, logged as `payment.refund_still_pending`.
  - A gateway error -> `retry_later`: the claim is released, the route answers 503 and Stripe redelivers.
  - When the payload and the provider disagree, the handler logs warn `payment.refund_event_stale`.
- 097 `finish_booking_deposit_refund`, defense in depth: `-> refunded` through a webhook is refused for an id
  that has a provider `refund_failed` event, in every status (the `status = 'refund_failed'` condition is
  removed). The fake mirrors it. Lock order and CAS are unchanged.
- Two existing tests (DB "finding 2" and unit "older attempt succeeds" in refund-redrive) seeded attempt 1 as
  provider-failed and then had that same id "succeed". That is exactly the edge now refused. Both now seed
  attempt 1 as failed in the app (actor system, no id), which keeps their intent: an older attempt that
  really succeeded still settles.

## Found on the real walk
- The payment logger spreads the data after `event`, so a data key named `event` overwrote the log name.
  The first stale line printed as `"event":"refund_succeeded"`. Renamed the key to `eventType`.
- Stripe refused the Retry's refund (400 invalid_request_error) on a payment whose only refund had failed
  with `expired_or_canceled_card`. For that failure, Retry cannot return the money through Stripe. Not fixed;
  reported.

## Prevention
- Settle money from the provider's current state, never from an event payload. Payloads route events; they
  do not decide outcomes.
- A "terminal at the provider" rule belongs on the refund id, not on one deposit status: every status the
  deposit can move through after the failure must refuse the id.
- Never put a key named `event` in `PaymentLog` data.
- Evidence: `.claude-workspace/artifacts/evidence/2026-11-27-book-014/w6d-*` (unit, DB, walk, gate).

## Follow-up (rulings r2 and r3, same day): one state per refund, and no duplicate refund requests
- **Problem.** The owner asked: "If it will eventually be back, we need a state to record and then update. Don't duplicate request." The deposit's status was the only record. A timeout ended the deposit refund_failed even when Stripe had made the refund, and a Retry could then ask for a second refund while the first was still open.
- **Fix: per-attempt state.**
  - 097 `booking_deposit_refund_attempts` gains `provider_status` (unknown / pending / succeeded / failed) and `provider_status_at`.
  - The status changes by CAS: unknown and pending can move to anything, succeeded can only move to failed (Stripe fails refunds after they succeed: the W6c reversal, seen again on this walk), and failed is terminal.
  - The deposit follows its attempts: refunded if any attempt succeeded, refund_pending while any attempt is unknown or pending, refund_failed only when every attempt failed.
  - An app-side failure, which names no refund, fails only an attempt that has no refund id.
- **Fix: no duplicate request.**
  - `issueRefund` calls `listRefunds` (Stripe `refunds.list` on the connected account) before every refunds.create.
  - If a refund is pending or succeeded, nothing is created. `adopt_booking_deposit_provider_refunds` records that refund on an attempt, and a Retry answers 409, or refunded if the refund already succeeded.
  - An `unavailable` error (network, timeout or 5xx) leaves the attempt unknown, so the stalled re-drive reconciles it with the same idempotency key.
- **Found.** Stripe refuses a re-refund after `expired_or_canceled_card` with `invalid_request_error`, code null ("A previous attempt to refund charge … failed"). Stripe's docs say to "arrange an alternative way to provide your customer with a refund" (https://docs.stripe.com/refunds#failed-refunds). The gateway error now carries `http_<status>` when Stripe sends no code. Behaviour is unchanged.
- **Prevention.** Keep the provider's state per provider object, and derive the aggregate from it. Ask the provider what exists before creating anything that moves money. A call that got no answer is "unknown", never "failed".

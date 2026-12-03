# 2026-11-28 BOOK-014: a refund that fails after it succeeded stayed "refunded"

## Problem
W6b's Stripe test-mode walk (card 4000000000005126): staff declined a paid booking, the deposit refund
`re_3UgmOuBsmWz9nN6A1Zt4V8Xy` succeeded and the deposit went `refunded`. About 6 minutes later Stripe failed
the refund (`expired_or_canceled_card`). The deposit stayed `refunded`, staff saw 已退款 and the diner was never
paid. Nothing was logged.

## Root cause
Two causes, both needed:
1. **State machine.** `finish_booking_deposit_refund` (097) and the in-memory fake accepted `refund_failed`
   only from `refund_pending`. A provider failure for a `refunded` deposit returned no row, so the handler
   answered `duplicate` with no log.
2. **Event mapping.** W6b's finding assumed `refund.updated` carried the failure. It doesn't. Read back from
   the Stripe API (W6b's events and W6c's), `refund.updated` keeps `status: succeeded` (only
   `destination_details` changed). The failure arrives only as `refund.failed`, 2 to 4 s later, plus
   `charge.refund.updated`. The adapter mapped only `refund.updated`, so even with (1) fixed, W6c's first
   real run stayed `refunded`.

## Fix
- 097, `finish_booking_deposit_refund`, webhook branch:
  - `refunded -> refund_failed` only when the event's refund id equals the deposit's recorded `refund_ref`
    (the F1 rule). An older attempt's id, an id never recorded, or a deposit refunded with no id of ours
    (provider dashboard) changes nothing.
  - The UPDATE is CAS on the locked status.
  - One `refund_failed` event, actor provider.
- Ordering guard (ruling r3): `refund_failed -> refunded` is refused for a refund id the provider already
  reported failed (a provider `refund_failed` event for that id). Stripe's failed is terminal, and its
  `refund.updated` (succeeded) and `refund.failed` are created seconds apart with no guaranteed order. Without
  the guard, a late "succeeded" would put the deposit back to `refunded`: the same silent loss.
- The fake mirrors both rules. The domain table gains `refunded -> refund_failed`.
- `handlePaymentEvent` logs `warn deposit.refund_reversed {depositId, refundRef, attempt}` on the flip.
- Stripe adapter: `refund.failed` (status failed) maps to `refund_failed`. `deploy/README.md` lists it in the
  Connect endpoint's events. The dashboard subscription is on the owner's release checklist.
- No new state, migration number or UI: staff Retry and the late-refund sweep already act on any
  `refund_failed`.

## Verified
- Unit, red first: w6c-refund-reversal.test.ts, the domain test and the adapter test.
- DB, red on the base function: booking-deposits.db.test.ts, W6c block.
- Mutation-killed: the guard disabled in the fake and in SQL each fails the "failed then late succeeded" test.
- Real Stripe test mode: the deposit went to `refund_failed` on `refund.failed`, with the warn line and the
  staff Retry button. A replayed late `refund.updated` (succeeded) answered `duplicate`.
- Evidence: `.claude-workspace/artifacts/evidence/2026-11-27-book-014/w6c-*`.

## Prevention
- Build classifier fixtures from REAL provider payloads, not from the event name (principle
  `sync_ack_is_not_delivery`: Kapso drifted silently too). W6c's adapter test uses the shapes Stripe sent.
- Every terminal state reachable from the provider needs its reverse edge reviewed: "can the provider take
  this back?" (refund succeeded -> failed), and "can a stale event undo it?" (ordering).
- When a walk finding names a provider event, read the event back from the provider API before planning the
  fix.

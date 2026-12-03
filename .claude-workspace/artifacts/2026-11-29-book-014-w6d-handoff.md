---
id: artifacts/2026-11-29-book-014-w6d-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-11-29
status: active
item: BOOK-014-W6d
state: done
brief: inline (team-lead dispatch BOOK-014-W6d, rulings r1, r2, r3)
base: d83557d33e8c0817f2addc904b13b2688dd1afbb
head: c821c3ee6b1c126133033c0a71591560409e9bfd (r2/r3 fix) plus this handoff's docs commit; earlier 9a9cfcdd (W6d fix), c7457ad6 (first handoff)
branch: feature/book-014-core
pushed: true
pr: https://github.com/xavierau/omc/pull/237
stage: poc
gate: {result: pass, note: "evidence/2026-11-27-book-014/w6d-gate.log, second block 'W6d r2 gate': resource-lock heavy, foreground, TSC_EXIT=0, VITEST_EXIT=0 captured directly (776 files passed / 20 skipped; 9154 tests passed / 201 skipped / 2 todo). w6d-eslint.log r2 block: 20 touched .ts files, exit 0."}
next: {owner: team-lead, action: "review W6d (9a9cfcdd + c821c3ee) on PR #237; owner decides the alternative refund path for expired_or_canceled_card (F-W6d-1, Stripe docs say refund the customer another way)"}
blockers: []
refs: [artifacts/2026-11-28-book-014-w6c-handoff, artifacts/2026-11-28-book-014-w6b-handoff, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-27-book-014-booking-deposits, kanban:BOOK-014]
---
ac:
  AC-1:
    result: pass
    evidence: "w6d-unit.log. W6d: 8/9 RED at d83557d3, GREEN. r2: w6d-r2-no-duplicate-refund.test.ts 5/6 RED before the use-case change (the all-failed guard passed), GREEN. Final GREEN over 222 payment/domain/adapter/repository/webhook/dashboard-booking files, 3015 tests."
    tests: "W6d: the staff-Retry race (two variants), the provider status decides over the payload, pending -> ignored, a gateway error -> 503 retry_later. r2: Retry while A is pending -> 409, no create, A adopted, A succeeds -> refunded. Retry after A succeeded late -> refunded, no create. A timeout after the provider made the refund -> unknown, the re-drive adopts it, no second create. A timeout with nothing at the provider -> the re-drive creates once with the same key. All failed -> exactly one new create, and a second press while it is pending creates nothing. listRefunds unavailable -> nothing created, the attempt stays unknown."
  AC-2:
    result: pass
    evidence: "w6d-db-tests.log. W6d: 3 cases RED on the base function, GREEN. r2: 4 cases RED on a scratch DB built with 097 at 9a9cfcdd, GREEN on the r2 097: 52/52 whole file; agent-booking-deposit.db 7/7."
    tests: "provider_status CAS (record -> pending, succeeded -> failed allowed, failed terminal, CHECK refuses others, the helper not callable); the deposit follows its attempts (incl. an app-side failure refused on an attempt with an id); adopt (unrecorded pending onto the current attempt, recorded refunds take their status, succeeded -> refunded with one event, only refund_pending at that attempt, a bad status raises); anon/authenticated cannot execute adopt."
  AC-3:
    result: pass
    evidence: "stripe-gateway.test.ts: getRefundStatus (W6d); listRefunds GET /v1/refunds with Stripe-Account, status mapping, more than one page -> error, errors without Stripe text; a refusal with no code carries http_400. booking-deposit-repository.test.ts: adoptProviderRefunds RPC args and mapping."
  AC-4:
    result: pass
    evidence: "w6d-walk.md. W6d: the Retry race replay, the app read A as failed from Stripe. r2 run 1 (5126, deposit 6be490b9): Decline -> refunded; refund.failed -> attempt succeeded -> failed, deposit refund_failed; 2 Retry presses, each one refunds.create refused with 'stripe refunds.create StripeInvalidRequestError http_400'; refunds.list = 1 refund after each press (w6d-r2-run1.log). r2 run 2 (7726, deposit ec0d4584): one logged local-DB setup step, then Retry -> 409 with deposit.refund_adopted and no create; the second press (the same POST, button hidden while pending) -> 409, nothing created; refunds.list = 1; the webhook then settled the deposit refunded (w6d-r2-run2.log). Screenshots w6d-r2-*."
  AC-5:
    result: pass
    evidence: "w6d-gate.log and w6d-eslint.log (see gate)"
  AC-6:
    result: pass
    evidence: "commits 9a9cfcdd and c821c3ee (fix:), journal debugging_journals/2026-11-29-book-014-refund-retry-race.md (with the r2 follow-up). Pushed with rtk proxy git push; ls-remote = c821c3ee = HEAD before this docs commit. PR #237 MERGEABLE/CLEAN at c821c3ee. PR comments: #issuecomment-7243354572 (W6d), #issuecomment-7249351347 (r2/r3)."
  r2-4:
    result: pass
    evidence: "Stripe's answer to a re-refund after expired_or_canceled_card: invalid_request_error, code null, 'A previous attempt to refund charge … failed' (probe; nothing created). Documented at https://docs.stripe.com/refunds#failed-refunds: 'If this occurs, you need to arrange an alternative way to provide your customer with a refund.' The gateway error now logs http_<status> when Stripe sends no code. No behaviour change."
decisions:
  - "getRefundStatus is called for refund_failed payloads too. An id never recorded on a deposit that is not refund_pending returns 'duplicate' without asking the provider."
  - "issueRefund lists before every create, including the first refund from paid, for uniformity. If the list fails, nothing is created and the attempt stays unknown."
  - "Adopted with the deposit still pending: Retry returns conflict (409, status refund_pending). Adopted succeeded: Retry returns ok, refunded."
  - "An attempt whose adoption put the live refund elsewhere (it made none) is marked failed."
  - "The deposit's refund_ref is the deciding refund: the succeeded one, else the pending one, else the event's id."
  - "listRefunds reads one page of 100; has_more -> PaymentGatewayError (cannot tell, so nothing is created)."
invariants:
  - "A refund webhook never settles from its payload; the outcome is the provider's current refund status."
  - "No refunds.create while the provider has a pending or succeeded refund on the payment."
  - "An attempt's failed is terminal; succeeded only becomes failed; the deposit follows its attempts."
  - "A call with no answer is unknown (refund_pending), never refund_failed; the same-attempt idempotency key is kept."
  - "Lock order (deposit row only), CAS updates and append-only deposit_events unchanged."
unverified:
  - "The deposit_conflict toast was checked in code (depositMoveToast 409 -> deposit_conflict -> deposit.conflict). It was not captured on screen: the walk screenshots are taken after a reload."
  - "That listRefunds ran before each 5126 create is proven in unit tests and by Stripe's unchanged list; there is no success log line for the list call itself."
  - "The Stripe dashboard subscription to refund.failed is still the owner's release-checklist action (from W6c)."
scope_drift:
  - "r1: DB booking-deposits.db.test.ts 'finding 2: an older attempt's id that succeeds' and unit refund-redrive 'an older attempt's refund id that succeeds' re-seeded (in 9a9cfcdd). Both were then replaced under r3 point 3, below."
  - "r3 point 2 ('unavailable' = unknown), 6 tests:"
  - "- bookings-deposit.test.ts 'the provider refuses' is now 'the provider gives no answer … the re-drive refunds it' (outside the brief's files_allowed; named in ruling r3)."
  - "- payment-threats 'a refund call that errors…'"
  - "- refund-redrive 1b 'a re-drive whose provider call fails…'"
  - "- refund-redrive 'a refund id we never recorded…' (503 retry_later, then the re-drive adopts)"
  - "- w6-fix F1 'a refund_failed deposit … Retry finds it already refunded'"
  - "- refund-redrive 1a keeps its 500 path by failing the call with 'rejected' instead of 'unavailable'"
  - "r3 point 3 (older-attempt cases unreachable under r2), replaced with r2 equivalents:"
  - "- unit refund-redrive older-attempt"
  - "- W6c r3 unit 'never-failed id settles a refund_failed deposit'"
  - "- W6d unit 'older never-failed ref'"
  - "- DB finding 2 (the adopt version)"
  - "- DB W6c r3 depB and DB W6d depO (now assert the app-side failure is refused)"
  - "Each changed or replaced test has a one-line comment naming the ruling."
  - "r3 point 4: src/infrastructure/supabase/repositories/booking-deposit-repository.ts and its test (approved)."
  - "The first r2 whole-project tsc check ran outside the heavy lock, once, during the fix loop; the gate ran under the lock."
in_flight: []
local_env_notes:
  - "Stack whatsapp-crm-w4 stopped, volume kept. It now has the r2 attempt columns and functions (applied with ALTER/CREATE OR REPLACE), the W6d and r2 walk bookings, and local booking_tokens copies minted per walk booking."
  - "Deposit ec0d4584 went through the logged setup step."
  - "Redis book014-w6b-redis stopped; stripe listen, next dev, scratch DB down; AGENTS.md removed."
  - "Stripe test objects left in place: pi_3UgxUtBsmWz9nN6A0cT5oiRf (refund failed) and pi_3UgxZHBsmWz9nN6A0ghrda0V (refund succeeded), plus the W6d walk's pi_3UgoZSBsmWz9nN6A3OA2aqlb."

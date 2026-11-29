---
id: artifacts/2026-11-29-book-014-w6d-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-11-29
status: active
item: BOOK-014-W6d
state: done
brief: inline (team-lead dispatch BOOK-014-W6d)
base: d83557d33e8c0817f2addc904b13b2688dd1afbb
head: 9a9cfcdd9fcf29f114f91f808a2b21b924a74271 (fix) plus this handoff's docs commit on top
branch: feature/book-014-core
pushed: true
pr: https://github.com/xavierau/omc/pull/237
stage: poc
gate: {result: pass, note: "evidence/2026-11-27-book-014/w6d-gate.log: resource-lock heavy, foreground, TSC_EXIT=0; VITEST_EXIT=0 captured directly (775 files passed / 20 skipped; 9142 tests passed / 197 skipped / 2 todo). w6d-eslint.log: eslint on the 10 touched .ts files exit 0."}
next: {owner: team-lead, action: "rule on the two re-seeded existing tests (scope_drift); review the W6d diff; F-W6d-1 (Stripe refuses Retry after expired_or_canceled_card) is the owner's call"}
blockers: []
refs: [artifacts/2026-11-28-book-014-w6c-handoff, artifacts/2026-11-28-book-014-w6b-handoff, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-27-book-014-booking-deposits, kanban:BOOK-014]
---
ac:
  AC-1:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6d-unit.log. RED at base d83557d3: 8 of 9 tests in w6d-refund-provider-state.test.ts failed; the guard (an older ref the provider never failed still settles) passed. GREEN: same 9, plus 123 payment/domain/adapter/webhook files (1977 tests), plus a re-run after the walk's log-key fix (4 files, 64 tests)."
    tests: "the race: A succeeded -> refunded, A failed -> refund_failed, Retry -> refund_pending (B), late A succeeded -> stays refund_pending, B settles. The same race with A pending at creation. Payload succeeded / provider failed -> refund_failed. Payload failed / provider succeeded -> refunded. Provider pending (both payloads) -> ignored + info payment.refund_still_pending. getRefundStatus throws -> 503 retry_later, nothing changed, the redelivery settles. An older never-failed ref settles. An unrecorded ref is not looked up."
  AC-2:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6d-db-tests.log, scratch DB (97 migrations). RED = MUTANT: base function, i.e. the status condition restored: the 3 new W6d cases fail, the re-seeded finding-2 case passes. GREEN: 48/48 (45 before + 3 new). Regression: agent-booking-deposit.db 7/7."
    tests: "Retry race (A succeeded, A failed, Retry, late A refunded -> 0, B -> 1). A provider-failed id from refund_pending (after Retry) and from refund_failed (sync provider failure) -> 0; an older id the app failed (actor system) still settles. Concurrent late A + current B + late A -> ['0','1','0'], one refund_succeeded event."
  AC-3:
    result: pass
    evidence: "w6d-unit.log, stripe-gateway.test.ts 'W6d getRefundStatus' block over Stripe.createFetchHttpClient: GET /v1/refunds/re_1 with stripe-account acct_1R; succeeded->succeeded, pending/requires_action->pending, failed/canceled->failed; HTTP 500/403/404 -> PaymentGatewayError unavailable/rejected/not_found, no Stripe text."
  AC-4:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6d-walk.md. Deposit 1f302679, booking 74de5b31, pi_3UgoZSBsmWz9nN6A3OA2aqlb paid with 4000000000005126. Staff Decline -> refunded (A = re_3UgoZSBsmWz9nN6A3qrwYRPW). refund.failed evt_3UgoZSBsmWz9nN6A3xADAwvY -> refund_failed. With the deposit row lock held, staff pressed Retry and A's real refund.updated (succeeded, evt_3UgoZSBsmWz9nN6A3navBCAD) was replayed, signed locally. Both queued, Retry first; the replay was processed while the deposit was refund_pending at attempt 2: 200 duplicate, no event row, and the app read A from Stripe as failed (log payment.refund_event_stale provider failed). Staff row screenshot after the replay: w6d-staff-row-after-replay-zh.png."
    deviation: "There is no ref B: Stripe refused the Retry's refunds.create (400 invalid_request_error) on this payment, so attempt 2 ended refund_failed (actor system). B settling is proven in unit (AC-1) and DB (AC-2) only."
  AC-5:
    result: pass
    evidence: "w6d-gate.log (see gate); w6d-eslint.log exit 0"
  AC-6:
    result: pass
    evidence: "commit 9a9cfcdd 'fix: BOOK-014 settle refund webhooks from the provider's current refund state' + debugging_journals/2026-11-29-book-014-refund-retry-race.md; pushed with rtk proxy git push; ls-remote refs/heads/feature/book-014-core = 9a9cfcdd = HEAD; PR #237 MERGEABLE / CLEAN at 9a9cfcdd; one PR comment https://github.com/xavierau/omc/pull/237#issuecomment-7243354572"
decisions:
  - "getRefundStatus is called for refund_failed payloads too (uniform: the provider decides both)."
  - "After the F4 check, a refund id never recorded on the deposit returns 'duplicate' without asking the provider. The SQL already returned no row for it in every status. This keeps stray or dashboard ids from causing a Stripe call or a 503 redelivery loop."
  - "Only a PaymentGatewayError from getRefundStatus becomes retry_later (warn payment.refund_status_unavailable with its code). Any other error is rethrown, so the existing 500 path releases the claim."
  - "When the payload and the provider disagree: warn payment.refund_event_stale {eventId, depositId, refundRef, eventType, provider}."
  - "Type name ProviderRefundStatus (port); the Stripe status mapping is shared by refund() and getRefundStatus() (refundStatus helper)."
invariants:
  - "A refund webhook never settles from its payload; the outcome is the provider's current refund status."
  - "A refund id with a provider refund_failed event never ends a deposit refunded, from refund_pending or refund_failed (SQL and fake)."
  - "An older attempt's ref that the provider never failed still settles refunded (money back)."
  - "Lock order (deposit row only in finish) and the CAS UPDATE are unchanged; deposit_events stays append-only."
unverified:
  - "F-W6d-1: why Stripe refused the Retry's refund. We log Stripe's type only (R64): 400 invalid_request_error, no code. The likely cause is expired_or_canceled_card on the payment's only refund. Stripe dashboard request log, acct_1UgkeeBsmWz9nN6A, 2026-11-28T16:40:13Z. If confirmed, staff Retry can never return money after this failure."
  - "The real-Stripe walk could not show B settling (see AC-4 deviation)."
  - "The Stripe dashboard subscription to refund.failed is still the owner's release-checklist action (from W6c)."
scope_drift:
  - "Two EXISTING tests changed, against AC-2 'add cases only, change none'. Both had encoded the refused edge (a provider-failed id later succeeding), so the fixed SQL rule could not pass them unchanged. Escalated to team-lead (SendMessage) before the change; no ruling had arrived when this was written. (1) booking-deposits.db.test.ts 'finding 2: an older attempt's id that succeeds': attempt 1 is now recorded, then failed with actor system and a null id. (2) refund-redrive.test.ts 'an older attempt's refund id that succeeds': attempt 1 is pending then app-failed, and attempt 2 is claimed with beginRefund. Both keep their intent. To undo: revert those hunks; they then fail under the fixed rule."
in_flight: []
local_env_notes:
  - "Stack whatsapp-crm-w4 stopped, volume kept. It holds the W6d finish function, the W6d booking and deposit (refund_failed, attempt 2), and one extra local booking_tokens row minted for this walk."
  - "The used W6b token's consumed_at was put back to its prior value."
  - "Redis book014-w6b-redis stopped; stripe listen and next dev stopped; scratch DB containers removed; AGENTS.md (next dev) removed."
  - "Walk tooling in the session scratchpad: w6d/ (sign-replay.cjs, race logs) and driver/staff.mjs, which gained a 'retry' command."
  - "Stripe test objects left in place: pi_3UgoZSBsmWz9nN6A3OA2aqlb and its failed refund re_3UgoZSBsmWz9nN6A3qrwYRPW on acct_1UgkeeBsmWz9nN6A."

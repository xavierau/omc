---
id: artifacts/2026-11-29-book-014-w6e-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-11-29
status: active
item: BOOK-014-W6e
state: done
brief: inline (team-lead dispatch BOOK-014-W6e)
base: 7a52effbb400ae4bc0d898b498bf66d48ff6c655
head: "88dfcf41 (probe evidence) plus this handoff's docs commit; 2e330e94 (fix), 7f83bf8e (review artifact)"
branch: feature/book-014-core
pushed: true
pr: https://github.com/xavierau/omc/pull/237
stage: poc
gate: {result: pass, note: "evidence/2026-11-27-book-014/w6e-gate.log: resource-lock heavy, foreground, TSC_EXIT=0, VITEST_EXIT=0 (777 files passed / 20 skipped; 9177 tests passed / 202 skipped / 2 todo). w6e-eslint.log: 14 touched .ts files, ESLINT_EXIT=0."}
next: {owner: team-lead, action: "re-review W6e (2e330e94) on PR #237 against reviews/2026-11-29-book-014-w6cd-refund-review; owner decisions still open: F-W6d-1 (closed-card alternative refund path) and the I-3 open question (refund the remainder vs stop with refund_failed; W6e stops)"}
blockers: []
refs: [reviews/2026-11-29-book-014-w6cd-refund-review, artifacts/2026-11-29-book-014-w6d-handoff, specs/2026-11-27-book-014-booking-deposits, kanban:BOOK-014]
---
ac:
  AC-1:
    result: pass
    evidence: "artifacts/evidence/2026-11-27-book-014/w6e-unit.log"
    red_runs:
      - "Run A (no source change): 14 red. I-1 rejected and not_found; I-2 four call-answer cases; I-3 three partial cases and the fake refusal; N-2 replay; test-gateway and Stripe amount mapping; N-1 idempotency_error."
      - "Run B (test-gateway N-2 fix only): the I-2 main sequence is red, deposit 'refunded'. In run A it was green only because N-2 hid it."
    green_run: "7 touched files, 118/118."
    tests:
      - "I-1: listRefunds rejected -> refund_failed, no create, not swept again; not_found -> refund_failed, then Retry lists before it creates; unavailable -> refund_pending (control)."
      - "I-2: timeout hides R1 succeeded, R1 fails (its webhook gets 503), the re-drive lists [R1 failed], and the same-key create replays 'succeeded' -> refund_failed, R1 recorded on attempt 1 as failed, no refund_succeeded event."
      - "I-2 also: call says succeeded / provider pending -> refund_pending with the ref; call pending / provider succeeded -> refunded; call succeeded / provider failed -> refund_failed; getRefundStatus unavailable -> ref recorded, attempt pending, the webhook settles it."
      - "I-3: partial succeeded, partial pending, and failed full + partial -> no create, warn deposit.partial_refund_outside_app {depositId, refundedMinor}, refund_failed. Full, or two partials adding up -> adopted, refunded. The fake refuses a partial total and another currency."
      - "N-1 (stripe-gateway.test.ts): 409 idempotency_key_in_use and 409 lock_timeout -> unavailable; idempotency_error -> unavailable; end to end, Stripe adapter + issueRefundOnce on a 409 -> attempt unknown."
      - "N-2 (payment-infrastructure.test.ts): a repeated key replays the original 'succeeded' after the refund failed."
      - "Route (bookings-deposit.test.ts): decline + provider rejects the refund call -> refund_failed, the message still says the deposit will be refunded, and the sweep doesn't pick it up."
  AC-2:
    result: pass
    evidence: "artifacts/evidence/2026-11-27-book-014/w6e-db-tests.log. Scratch DB from migrations 001..097."
    red: "With 097 at HEAD 7f83bf8e, the new adopt case is red ('' instead of 'partial total 10000 of 40000'). R58 also timed out once at 5559 ms against a 5000 ms limit (machine load); it passes in the green run."
    green: "Rebuilt with the W6e 097: booking-deposits.db 53/53 and agent-booking-deposit.db 7/7."
    tests: "adopt raises 'partial total' for a partial succeeded, failed full + pending partial, another currency, and an empty list. It raises 'bad refund' for a missing amount, a lower-case currency, or a negative amount. Nothing changes (state, provider_status, ref, events). Two partials adding up -> refunded with one event. A non-refund_pending deposit -> '' with no raise. Derivation and CAS cases unchanged; the helper only adds amounts."
  AC-3:
    result: pass
    evidence: "stripe-gateway.test.ts W6e block (in w6e-unit.log) over Stripe.createFetchHttpClient(stub fetch): listRefunds amount+currency -> Money (10000/HKD, 30000/HKD); 409 idempotency_key_in_use -> unavailable; 409 lock_timeout -> unavailable; idempotency_error -> unavailable ('stripe refunds.create StripeIdempotencyError http_400'); 403 permission -> rejected with no account text."
  AC-4:
    result: pass
    evidence: "w6e-gate.log (TSC_EXIT=0, VITEST_EXIT=0) and w6e-eslint.log (ESLINT_EXIT=0)."
  AC-5:
    result: pass
    evidence: "7f83bf8e docs (the review artifact and its INDEX line, as they were); 2e330e94 fix: with the exact title, plus journal debugging_journals/2026-11-29-book-014-refund-review-fixes.md; 88dfcf41 docs (probe). Pushed with rtk proxy git push; ls-remote = 88dfcf41 = HEAD before this handoff commit. PR #237 MERGEABLE/CLEAN at 88dfcf41. PR comment #issuecomment-7249727956 maps each finding to its commit and tests."
  real_stripe:
    result: pass
    evidence: "artifacts/evidence/2026-11-27-book-014/w6e-walk.md, w6e-i3-probe.log, w6e-i3-probe.ts.txt"
    summary: "pi_3UgyAEBsmWz9nN6A01oYJuUq (HK$400, pm_card_visa) with a HK$100 API refund re_3UgyAEBsmWz9nN6A04PCFrue. The real adapter's listRefunds carries amount {10000, HKD}. issueRefundOnce -> refund_failed, no create, warn partial_refund_outside_app. Stripe still has 1 refund."
    deviation: "A script, not the local stack plus a staff Decline: the Stripe side is real, the DB side is FakeDepositLedger (097 proven separately in AC-2)."
decisions:
  - "I-1: a non-PaymentGatewayError from listRefunds (code 'internal') also goes through fail(), as the create path already did. has_more (adapter 'rejected') now ends refund_failed instead of staying pending; staff see it."
  - "I-2: any getRefundStatus error after the create (not only 'unavailable') leaves the attempt pending with its ref. The ref is recorded, so the webhook settles it; the stalled sweep skips rows with a ref. A ref the list reported failed is settled failed without asking getRefundStatus."
  - "I-3: the partial total counts only pending + succeeded refunds in the deposit's currency. The attempt fails with code partial_refund_outside_app, and refundedMinor is logged."
  - "I-3 server side: the adopt RPC raises 22023 ('partial total X of Y') and changes nothing, rather than failing the attempt. The app never calls it with a partial total; a raise makes a bug loud. Validation and the total run after the not-refund_pending early return, so a settled deposit still returns '' as before."
  - "N-1: StripeIdempotencyError maps to unavailable, as fixed in the brief. That error is also what Stripe sends when a key is reused with different parameters. For us those parameters never differ (same deposit, same full amount), but if they ever did, the row would stay refund_pending and be re-driven every sweep."
  - "N-2: only successful refund answers are replayed per key; error answers are not cached (Stripe caches those too, but no test needs it)."
  - "Real Stripe run: done as an API + adapter + use-case probe, not through the local stack and UI; reason in real_stripe.deviation."
invariants:
  - "A refund webhook and a refund call both settle from the provider's current status (getRefundStatus), never from a payload or a call answer."
  - "No refunds.create while the provider has pending or succeeded refunds on the payment, full or partial."
  - "Only 'no answer' (unavailable) leaves an attempt unknown; every definitive refusal ends refund_failed."
  - "A ref the provider reported failed never settles refunded."
  - "Attempt CAS, derivation, the deposit-row lock and append-only deposit_events unchanged; no new state, migration number or UI change; adopt keeps REVOKE PUBLIC/anon/authenticated + GRANT service_role (same signature)."
unverified:
  - "Not run through the browser or the local Supabase stack: the probe used the fake ledger for the DB side."
  - "N-1's overlapping-cron sequence was not replayed against real Stripe; the 409 mapping is proven over the SDK with a stubbed fetch only."
  - "The idempotency_error-as-unavailable trade-off (decisions, N-1) is untested against real Stripe."
scope_drift:
  - "Existing tests changed, each with a W6e comment, no assertion removed:"
  - "- w6-fix-refund-states F4 race: failNext('getRefundStatus') before the refund, so the app's new status read gets no answer and the race still holds."
  - "- w6d-refund-provider-state, two tests: getRefundStatus counted from a baseline after the refund call."
  - "- stripe-gateway 'W6d r2 listRefunds statuses mapped': fixture rows carry amount/currency and the expectations carry amount."
  - "- booking-deposit-repository adopt payload: carries amount_minor/currency."
  - "- booking-deposits.db adopt helper: sends amounts (default HK$400)."
  - "Test-discipline slips during the fix loop, outside the heavy lock: one whole-project `npx tsc --noEmit` (exit 0) and one vitest run over the payment folders (not touched files only). The gate itself ran once, under the lock."
in_flight: []
local_env_notes:
  - "Scratch DB book014-scratch-pg removed (scratch-db.sh down). The local stack whatsapp-crm-w4 was not started."
  - "Stripe test object left in place: pi_3UgyAEBsmWz9nN6A01oYJuUq (partially refunded, metadata w6e=i3-probe)."

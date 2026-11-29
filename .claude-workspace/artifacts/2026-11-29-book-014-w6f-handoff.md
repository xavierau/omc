---
id: artifacts/2026-11-29-book-014-w6f-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-11-29
status: active
item: BOOK-014-W6f
state: done
brief: inline (team-lead dispatch BOOK-014-W6f)
base: a70246579ab78539c4b7d2524ce2b2e7c7a50ff6
head: "2e1df94d (fix) plus this handoff's docs commit; f8b48640 (re-review artifact)"
branch: feature/book-014-core
pushed: true
pr: https://github.com/xavierau/omc/pull/237
stage: poc
gate: {result: pass, note: "evidence/2026-11-27-book-014/w6f-gate.log: resource-lock heavy, foreground, TSC_EXIT=0, VITEST_EXIT=0 (778 files passed / 21 skipped; 9186 tests passed / 206 skipped / 2 todo). w6f-eslint.log: 12 touched .ts files, ESLINT_EXIT=0."}
next: {owner: team-lead, action: "re-review W6f (2e1df94d) on PR #237 against reviews/2026-11-29-book-014-w6e-rereview. Owner decisions still open: F-W6d-1 (closed-card alternative refund path) and the I-3 remainder question (W6f keeps refund_failed for any partial or split refund outside the app)."}
blockers: []
refs: [reviews/2026-11-29-book-014-w6e-rereview, reviews/2026-11-29-book-014-w6cd-refund-review, artifacts/2026-11-29-book-014-w6e-handoff, kanban:BOOK-014]
---
ac:
  AC-1:
    result: pass
    evidence: "artifacts/evidence/2026-11-27-book-014/w6f-unit.log (red + green)"
    red: "No source change (HEAD f8b48640), new w6f file + the W6e replacement: 10 red, VITEST_EXIT=1. I-4: two succeeded parts adding up, succeeded + pending parts adding up, the fake store refusing a split; the W6e replaced test; the two W6e warn-line tests (new `refunds` field). F2: older than 15 min settled refunded, settled refund_failed, read unavailable then next run, still pending (read once)."
    green: "14 touched/related files, 203/203, VITEST_EXIT=0."
    tests:
      - "I-4: two succeeded partials summing to HK$400 -> no create, warn deposit.partial_refund_outside_app {depositId, refundedMinor: 40000, refunds: 2}, refund_failed, attempt 1 failed, no refund_succeeded event."
      - "I-4: succeeded part + pending part summing to the full amount -> no create, refund_failed."
      - "I-4: one full refund next to a failed partial -> adopted, refunded, the full one recorded on attempt 1. One pending full refund -> adopted, refund_pending with its id, its webhook settles it."
      - "I-4: FakeDepositLedger.adoptProviderRefunds refuses a split total (succeeded 25000 + pending 15000) and changes nothing."
      - "F2: attempt pending with its id, provider settled it, no webhook delivered, 16 min later the sweep -> refunded, actor provider, no refunds.create. Same with failed -> refund_failed."
      - "F2: 14 min old -> getRefundStatus not called, unchanged. getRefundStatus unavailable -> unchanged, warn deposit.pending_refund_status_unknown, next run settles it, no create. Still pending -> read once, unchanged, no create. Settled by its webhook first -> not read again, one refund_succeeded event."
      - "Repository: listPendingRefunds sends {p_limit, p_older_than_seconds} to pending_booking_deposit_refunds and maps {deposit_row, attempt_no, attempt_ref}."
  AC-2:
    result: pass
    evidence: "artifacts/evidence/2026-11-27-book-014/w6f-db-tests.log. Scratch DB from migrations 001..097."
    red: "097 at HEAD f8b48640 with the W6f test file: 4 red, VITEST_EXIT=1 (the replaced W6e split case, the W6f I-4 split cases, the listing, its grants)."
    green: "Rebuilt with the W6f 097: booking-deposits.db 56/56 and agent-booking-deposit.db 7/7, VITEST_EXIT=0."
    tests:
      - "W6f I-4: adopt raises '(2 live refunds)' for two succeeded parts, two pending parts, a full refund next to another live one, and a full HKD next to a full USD. Nothing changes (state, provider_status, ref, events). One full pending refund next to two failed ones is adopted."
      - "W6f F2: pending_booking_deposit_refunds returns, oldest first, attempts pending with an id older than the cutoff (attempt 1; and attempt 2 of a retried deposit with its own id). It leaves out a 14-minute-old one, a pending attempt with no id, and a settled deposit. A 13-minute cutoff takes the young one too. No link_token_hash in the row. Settled by finish (attempt NULL, the id, provider), it drops out. anon and authenticated: permission denied."
      - "Real PostgREST (scratch-db.sh rest, unmocked supabase-js): bookingDepositStore.listPendingRefunds maps the deposit row, the attempt and its id; a 20-minute cutoff leaves it out. 1/1."
  AC-3:
    result: pass
    evidence: "w6f-gate.log (TSC_EXIT=0, VITEST_EXIT=0) and w6f-eslint.log (ESLINT_EXIT=0)."
  AC-4:
    result: pass
    evidence: "f8b48640 docs (the re-review artifact and its INDEX line, as they were); 2e1df94d fix: with the exact title, plus the journal update in debugging_journals/2026-11-29-book-014-refund-review-fixes.md; this handoff and the evidence in a docs commit. Pushed with rtk proxy git push. ls-remote, MERGEABLE state and the PR comment URL: in the return block."
decisions:
  - "I-4 'single': exactly one non-failed refund on the payment, in any currency. One full refund next to another live one, even a tiny one or one in another currency, is refused too. `refundedMinor` stays the same-currency sum of the live refunds, and `refunds` counts every live one."
  - "I-4 server side: the RPC message is 'partial total X of Y (N live refunds)', so the W6e /partial total X of Y/ assertions still match unchanged."
  - "F2 listing: a new 097 function `pending_booking_deposit_refunds(p_limit, p_older_than_seconds)` RETURNS TABLE (deposit_row jsonb without link_token_hash, attempt_no, attempt_ref), plus the partial index `booking_deposit_refund_attempts_pending_idx`. stalled_booking_deposit_refunds is unchanged. The age is `provider_status_at < now() - make_interval(secs => p)` (database clock). Only deposits in refund_pending are listed. The listing returns the ATTEMPT's id, not booking_deposits.refund_ref."
  - "F2 sweep: listed after the stalled re-drive and before the late-refund claims, in batches of 5, at most 50 per run. Any getRefundStatus error (not only 'unavailable') leaves the row unchanged with a warn line. The sweep never settles without the provider's word. A row-level failure is logged at error and does not stop the batch."
  - "F2 result: RedriveRefundsResult and the cron response keep their shape (no new count). Adding one would have changed eight existing toEqual assertions. Each re-read writes an info line deposit.pending_refund_reread {depositId, attempt, refundRef, provider, status}."
invariants:
  - "No refunds.create for a pending-with-ref attempt; the sweep only reads and settles."
  - "Settlement only from getRefundStatus, through finish_booking_deposit_refund (attempt NULL, the id, actor provider): the deposit row lock, the attempt CAS and the provider-failed backstop are the webhook's."
  - "No new deposit state, no new migration number, no UI change; lock order deposit then booking (the listing takes no lock); new function REVOKE PUBLIC/anon/authenticated + GRANT service_role; adopt keeps its signature and grants."
  - "No Stripe type, id format or import outside src/infrastructure/payments/stripe/**."
unverified:
  - "Not run against real Stripe or through the browser. The F2 path uses the existing getRefundStatus adapter, which W6d proved against Stripe."
  - "Starvation: rows that stay pending at the provider (or get no status answer) keep their provider_status_at, so they stay at the head of the oldest-first LIMIT 50. 50 or more of them would starve newer ones, the same shape as F1 for the stalled re-drive. Card refunds rarely stay pending that long; not handled."
scope_drift:
  - "Replaced, per the team-lead ruling: the W6e unit test 'two partial refunds that add up to the deposit -> adopted' is now '... -> NOT adopted: no create, a warn line, refund_failed'. The DB lines in 'W6e I-3: adopt refuses a partial total ...' that asserted two partials adopted now assert a raise '(2 live refunds)', nothing changed, then one full refund adopted, with the same single-event and 'not refund_pending' checks after."
  - "Changed by the brief's log shape: the two W6e I-3 warn-line assertions ('HK$100 of HK$400 ...', 'failed full + succeeded partial ...') gain `refunds: 1`. No other assertion changed."
  - "Removed per M-1: the stripe-gateway tests '409 idempotency_key_in_use', '409 lock_timeout' and 'N-1 through the use case: ... answered 409', plus the now-unused issueRefundOnce import."
  - "Added outside the AC list: src/infrastructure/supabase/__tests__/pending-refunds-postgrest.db.test.ts (real-PostgREST smoke of the new RPC's row shape; memory: fakes hid schema mismatch)."
in_flight: []
local_env_notes:
  - "Scratch DB and PostgREST book014-scratch-pg / book014-scratch-rest removed (scratch-db.sh down)."
  - "Red DB run: 097 was swapped to HEAD's copy only for `scratch-db.sh up`, then restored from a scratchpad copy before the commit (the diff was checked)."

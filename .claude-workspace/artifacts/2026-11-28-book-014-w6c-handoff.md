---
id: artifacts/2026-11-28-book-014-w6c-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-11-28
status: active
item: BOOK-014-W6c
state: done
brief: inline (team-lead dispatch BOOK-014-W6c, rulings r1, r2, r3)
base: eccc548c59f90a4d0f5d7bfbb314c1913afc5385
head: the W6c fix commit on top of eccc548c (see the pushed tip of feature/book-014-core and the PR #237 comment)
branch: feature/book-014-core
pushed: true
pr: https://github.com/xavierau/omc/pull/237
stage: poc
gate: {result: pass, note: "evidence/2026-11-27-book-014/w6c-gate.log: resource-lock heavy, foreground: TSC_EXIT=0; full vitest 774 files passed / 20 skipped, 9124 tests passed / 194 skipped / 2 todo, 0 failed. Caveat: vitest's own exit code was piped through sed; the summary shows 0 failed files. eslint on the 8 touched .ts files: exit 0 (w6c-eslint.log)."}
next: {owner: team-lead, action: "review the W6c diff; owner adds refund.failed to the Stripe Connect endpoint subscription (release checklist) before the #237 merge decision"}
blockers: []
refs: [artifacts/2026-11-28-book-014-w6b-handoff, artifacts/2026-11-28-book-014-w6-fix-handoff, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-27-book-014-booking-deposits, kanban:BOOK-014]
---
ac:
  AC-1:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6c-unit.log. RED at base eccc548c: the domain W6c test and 4 of the 8 first use-case tests failed; the 4 guards passed (older attempt's id, an id never recorded, a dashboard refund, succeeded on refunded = duplicate). Adapter RED while refund.failed was unmapped. MUTANT: the fake ordering guard disabled -> 'failed then a late succeeded' fails. GREEN: 16 payment/domain/repository/webhook files, 178 tests; the 14 W6c tests are listed by name."
    tests: "src/application/payments/__tests__/w6c-refund-reversal.test.ts (12), booking-deposit-domain.test.ts (refunded -> refund_failed), stripe-gateway.test.ts (refund.failed -> refund_failed; refund.updated succeeded -> refund_succeeded; refund.failed with another status -> nothing)"
  AC-2:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6c-db-tests.log, src/infrastructure/supabase/__tests__/booking-deposits.db.test.ts on the scratch DB (scripts/book-014/scratch-db.sh, 97 migrations, exit 0). Six W6c tests were added and none were changed or removed. RED, base function: 5 failed, 1 passed (the guard). MUTANT, ordering guard off: the order test fails. GREEN: 45/45. Regression: agent-booking-deposit.db 7/7."
    tests: "matching ref flips once (actor provider, provider_ref), and Retry then starts attempt 2; unknown, null, older-attempt and dashboard refs change nothing; 3 concurrent calls -> one transition, one event; with lock_timeout, a held booking row does not block and a held deposit row does (deposit lock only, so the order is kept); a late_payment flip is claimed by the sweep at attempt 2 after 15 min; order: succeeded then failed -> refund_failed, failed then a late succeeded -> stays refund_failed, an id never failed by the provider still settles"
  AC-3:
    result: pass
    evidence: "Unit (w6c-unit.log): staff Retry (retryDepositRefund, which the deposit refund route calls for refund_failed) gives attempt 2, key refund:<id>:2, refunded; the late sweep retries the flipped late_payment deposit after the backoff. DB: claim_late_booking_deposit_refund_retries claims it as attempt 2. Real UI: Retry shown (AC-4). No change was needed in late-refund-retries.ts, the route or depositRowActions."
  AC-4:
    result: pass
    evidence: "evidence/2026-11-27-book-014/w6c-walk.md. Run 1 (deposit 9257c6ab) exposed the unmapped refund.failed. Run 3 on the final code (deposit 2b41523b, booking 740bad7d): paid with 4000000000005126 (pi_3UgndoBsmWz9nN6A0RMY7N0T); staff Decline -> refunded with re_3UgndoBsmWz9nN6A0zRE0Ugs; refund.updated evt_3UgndoBsmWz9nN6A0rJVyDqh (succeeded) -> duplicate; refund.failed evt_3UgndoBsmWz9nN6A0d6R53uw -> refund_failed at 15:36:49Z; warn deposit.refund_reversed; event refund_failed:provider. Staff row 退款失敗 + 重試退款 (w6c-staff-row-refund-failed-zh.png). A local signed replay of the real refund.updated(succeeded) afterwards -> duplicate, stays refund_failed. Run 2 (deposit 71be8bec) passed the same way before the guard existed. Teardown done, volumes kept."
  AC-5:
    result: pass
    evidence: "w6c-gate.log (see gate above); w6c-eslint.log exit 0"
  AC-6:
    result: pass
    evidence: "commit 'fix: BOOK-014 refund that fails after success moves deposit to refund_failed' + debugging_journals/2026-11-28-book-014-refund-reversal.md; pushed with rtk proxy git push; ls-remote == HEAD and PR #237 mergeable state in the PR comment; one PR #237 comment maps finding A -> commit with AC results"
decisions:
  - "Ruling r3 ordering guard: refund_failed -> refunded is refused in the webhook branch only while the deposit is refund_failed and a provider refund_failed event exists for that ref. A refund_pending deposit keeps the older-attempt success edge (the existing finding-2 DB test asserts it)."
  - "The outcome stays 'refund_settled'; the warn line marks the flip. The log's attempt is the attempt the ref was recorded for (refundAttemptOf)."
  - "Adapter: refund.failed maps to refund_failed only when the object's status is failed."
  - "The DB lock test holds each lock 1.5 s with a 400 ms lock_timeout and a 20 s test timeout; 5/5 stable."
invariants:
  - "A refunded deposit leaves refunded only through the refund id recorded on it, reported failed by the provider."
  - "A refund id the provider reported failed never ends a refund_failed deposit refunded."
  - "deposit_events stays append-only; one refund_failed row per flip under concurrent delivery."
unverified:
  - "Out-of-order residual (not covered by r3): if staff press Retry (refund_pending, attempt 2) BEFORE the late refund.updated(succeeded) for the reversed attempt-1 ref arrives, the existing older-attempt success edge ends the deposit refunded. Needs a Retry within the ~2-4 s between the two Stripe events."
  - "The Stripe dashboard subscription to refund.failed (owner action, release checklist). Until then a deployed app never hears about these failures."
  - "src/domain/ports/booking-deposit.ts doc comment on FinishRefundArgs still says failed -> refund_failed only for the current attempt (file outside files_allowed)."
scope_drift:
  - "stripe-events.ts refund.failed mapping and deploy/README.md: approved in ruling r3"
in_flight: []
local_env_notes:
  - "Stack whatsapp-crm-w4 stopped, volume kept. It carries the final W6c finish function and three W6c bookings; run 1's deposit 9257c6ab stays refunded (its refund.failed was ignored before the adapter fix)."
  - "Redis book014-w6b-redis stopped; stripe listen and next dev stopped; scratch DB containers removed; AGENTS.md (written by next dev) removed; .next was removed once to clear a Fast Refresh reload loop."
  - "The fake admin walk-admin@example.test has a new random password (session scratchpad only)."
  - "Stripe test objects left in place (3 payments, 3 failed refunds on acct_1UgkeeBsmWz9nN6A)."

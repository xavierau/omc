---
id: artifacts/2026-12-03-eats365-p1-r3-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-03
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r3 brief-v1, main 2026-12-03, second /code-review G1-G9 on PR #259)
base: 98400fab43d4dba5fdc1bc9541c180e2b5432283
head: 29e2be41
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-03T15:50Z, note: "repo has no gate script; tsc + full vitest once each under the heavy lock"}
next: {owner: main, action: "re-review 98400fab..head; the r2 open rulings (F1 104 to PROD/DEV, F9) still stand"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-03-eats365-p1-r2-dev-handoff, tests/evidence/2026-12-03-eats365-p1-r3]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1-r3/ac1-red.log (G1 G3 G4 G5 G7 G9 failing first) + ac1-red-g4-recheck.log (G4 re-proven red against r2 use cases after a test-hook fix, below); ac1-green.log 908 passed, 31 skipped"}
  AC-2: {result: pass, evidence: "ac2-db-red.log (5 failing on the r2 functions: G2 race returned 'replay' with the other coupon's reference, G8 void amount 0, G2 helper + G3 RPC missing); ac2-db-green.log 26/26, RUN_DB_TESTS=1 PGPORT=55622, includes the G2 concurrency case; migration-104-reapply.log"}
  AC-3: {result: pass, evidence: "ac3-tsc.log (heavy lock, tsc exit 0)"}
  AC-4: {result: pass, evidence: "ac4-full-vitest.log (heavy lock, 816 files passed, 9711 tests passed, 0 failed)"}
  AC-5: {result: pass, evidence: "PR #259 body: finding-to-test map G1-G9 added; rtk proxy git ls-remote SHA = HEAD (checked after the push)"}
decisions:
  - "G1: pre-auth bucket `eats365:sid-ip:<sid>:<ip>` 240/min, Sid-only ceiling 1200/min, both before the integration read; partner budget 120/min per Sid after the key matches. No bucket is keyed on IP alone. The Sid is lowercased before keying so case variants of one UUID cannot open new buckets or dodge the ceiling. Accepted limit: an attacker on the SAME IP as the POS, using the victim's Sid, shares that (Sid, IP) bucket; only reading the DB per call could tell them apart"
  - "G2: new eats365_token_outcome(integration, token, coupon, member) holds the token rule (mismatch -> token_mismatch, rolled back -> used, else replay); the redeem main path and its unique_violation handler both call it"
  - "G3: query-side filter via a new RPC eats365_member_coupons(restaurant, member, limit) (SETOF coupons, limit capped at 200) with the redeem RPC's rules, live redemptions of any coupon type excluded, ordered expires_at NULLS LAST, id. The TS isCouponRedeemable + hasEats365Offer filter stays as a drift guard. findLiveRedemptionCouponIds and listActiveMemberCoupons were orphaned and removed"
  - "G4: catch-and-log (afterCommit in src/application/eats365-crm/after-commit.ts), each step separately, so one failed event does not skip the others. Also covers updateMemberLastVisit after close (same post-commit failure mode). Log line: route, sid, step, error message; no key, no request, no phone"
  - "G5: phone lookup selects up to 2 rows ordered created_at, id; the '+' form wins, else the legacy row. (restaurant_id, phone) is unique, so at most one row per form. Both lookups now read an array (no maybeSingle)"
  - "G6: deduct-pos-points records a void event as type 'void' (was always 'refund'); process-pos-webhook keeps sale -> award, refund|void -> deduct, with a comment; link-pos-customer uses an exhaustive switch. The dashboard pos-transactions route passes rows through with no type branch, so nothing changed there"
  - "G7: close follow-up = last visit for every 'closed' with a member; the pos_transaction/points/pos_refund events still only when points > 0 (unchanged behaviour)"
  - "G8: eats365_apply_pending_reversals gained p_amount (sale amount); a pending void takes it, a pending refund keeps its own amount. Local re-apply dropped the old 5-arg signature first"
  - "G9: handler maps an exception on a code_2005 route to HTTP 200 {message_code 2005, error_message 'Temporarily unavailable, please retry'}; transaction and member routes keep HTTP 500"
failed:
  - tried: "beforeEach(() => vi.mocked(emitEvent).mockReset().mockResolvedValue('evt-1'))"
    why: "the arrow returns the mock, which vitest runs as the test's teardown, so the rejecting mock was called once more after the test and failed it even with correct code"
    evidence: "transcript; ac1-red-g4-recheck.log re-proves G4 red with the block-bodied hook"
    replaced_by: "beforeEach(() => { ... })"
invariants:
  - "Any stack that applied the r2 104 needs `DROP FUNCTION public.eats365_apply_pending_reversals(UUID, TEXT, UUID, INTEGER, NUMERIC)` before re-running the file (r1 stacks also need the two r2 drops)"
  - "Every eats365_% function is REVOKEd from PUBLIC/anon/authenticated; the grants DB test covers the two new ones"
  - "DB tests created and deleted only their own restaurants; no owner integration, member or coupon touched; no process stopped or started (no eats365-dev-app/tunnel was running)"
unverified:
  - "DEV/PROD migration level (out of scope, as r2)"
  - "Real Eats365 test-center traffic (owner, spec AC-12)"
scope_drift: []
in_flight: []
review_focus:
  - "supabase/migrations/104_eats365_crm.sql: eats365_token_outcome + the redeem EXCEPTION branch (G2); eats365_member_coupons vs eats365_redeem_coupon rule parity (G3)"
  - "src/application/eats365-crm/authenticate.ts: bucket keys and order (G1)"
  - "src/application/eats365-crm/transactions.ts + after-commit.ts (G4, G7)"
next_step: "Main: re-review 98400fab..29e2be41 (+ this docs commit)."
---

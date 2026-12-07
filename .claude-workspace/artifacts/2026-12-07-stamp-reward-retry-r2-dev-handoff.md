---
id: artifacts/2026-12-07-stamp-reward-retry-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
item: EATS-005
state: done
brief: inline (brief-v1 EATS-005 r2, main 2026-12-07)
base: f9dc16f4d1b6789db4917885ac4901551bec3a02
head: ceafe029  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/eats365-stamp-reward-retry
pr: https://github.com/xavierau/omc/pull/267 (base feature/eats365-p2-pos-stamps)
pushed: true
stage: poc
suite_changed: "added only: 5 unit (issue-stamp-card-reward.reward-read.test.ts), 4 unit (issue-stamp-card-reward.test.ts), 6 PostgREST DB, 2 psql DB. issue-stamp-card-reward.test.ts: getRewardById mock renamed to findRewardById, card fixture gained completedAt, adopt module mocked to false; no assertion changed or removed"
gate: {result: pass, log: tests/evidence/2026-12-07-stamp-reward-retry-r2/gate.log}
next: {owner: main, action: "dispatch re-review round 1 of PR #267 on C1, I1, M1, M3 (range f9dc16f4..head)"}
blockers: []
refs: [reviews/2026-12-07-stamp-reward-retry-review, specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, artifacts/2026-12-07-stamp-reward-retry-dev-handoff, tests/evidence/2026-12-07-stamp-reward-retry-r2, kanban:EATS-005]
---
ac:
  AC-1: {result: pass, evidence: "red.log: findRewardById not a function (3), 'a reward read error propagates' resolved reward_missing; PostgREST 'r2 C1' errored 0 (card marked failed). green.log: reward-read unit 5/5; PostgREST 'r2 C1: a reward read error leaves the card pending (errored, not failed); the next run issues it' (errored 1, failed 0, 'false::false', then issued 1, 'true:true:false'); 'AC-3 (R5): the card's reward no longer exists -> marked failed, not retried' still green"}
  AC-2: {result: pass, evidence: "red.log: 'r2 I1: an old-code coupon ... inside the window' minted 1 (expected 0). green.log: that test -> issued 0, already_issued 1, 1 coupon, card reward_coupon_id = the old coupon, no reward_redeem event, a second run mints 0; it.each 'created after the window' (+11 min), 'created before the card completed' (-1 min), 'of another member' -> not adopted, the card gets its own linked coupon"}
  AC-3: {result: pass, evidence: "green.log: unit 'r2 M1: the event write fails -> still issued, warned with the card id'; PostgREST 'r2 M1' (createEvent rejects once on the completing staff scan -> card issued, sendTextMessage 1, sendImageMessage 1, one in_progress card); psql 'r2 M3' x2 (column privileges after 108 applied twice; authenticated INSERT and UPDATE of stamp_card_id -> 'permission denied for table coupons'; red was the RLS error / no error). migration-108-r2-local.log: full 108 twice in a rolled-back txn 'twice ok'"}
  AC-4: {result: pass, evidence: "gate.log: tsc exit 0; full vitest 837 files passed, 37 skipped, 0 failed; 9977 tests passed, 425 skipped. Base f9dc16f4 run (stamp-reward-retry/ac7-gate.log): 836 / 9968 / 417, 0 failed -> +1 file, +9 unit, +8 skipped DB tests, 0 new failures. push.log: ls-remote == HEAD; PR #267 body r2 section"}
decisions:
  - "M3: a column-level REVOKE does not narrow Postgres's table-wide grant (anon and authenticated hold table INSERT/UPDATE on coupons), so the literal REVOKE would be a no-op. 108 instead revokes table INSERT/UPDATE from anon/authenticated and grants both on every coupons column except stamp_card_id (DO block from information_schema, re-runnable). No app code writes coupons with a user-session client (all through createServerSupabaseClient). Side effect: a column a later migration adds to coupons is not insertable/updatable by anon/authenticated unless granted"
  - "I1 lives in adopt-legacy-stamp-reward-coupon.ts + legacy-stamp-reward-coupon-repository.ts + one line in issue-stamp-card-reward.ts, so removing it next release is deleting two files and one line [decide_yourself: names]"
  - "I1 window = 10 min after completed_at, created_at >= completed_at, oldest first, type reward, stamp_card_id IS NULL, description = reward name; the adopted coupon is not given a stamp_card_id (the card's reward_coupon_id points at it)"
  - "I1 runs after the reward check: a card whose reward is gone is marked failed whether or not an old coupon exists (no mint either way)"
  - "M1 warn logs the error name only, as the reconcile does (R3: counts and ids in logs)"
  - "Local DB: the column-privilege block alone was applied for real (rest of 108 already applied; 0 pending cards, so a full re-run's backfill would have been a no-op anyway)"
failed: []
invariants:
  - "A reward read error never marks a card failed"
  - "A retry never mints when an unlinked old-code coupon for the card exists inside the window"
  - "An issued coupon is reported issued even when its event write fails"
  - "Only the service role (or owner) can set coupons.stamp_card_id"
unverified:
  - "I1 residual: a points redemption of the same reward by the same member within 10 min of the completion is adopted as the card's coupon (review accepted; same outcome as the old README step)"
  - "I1 residual: two old-code completions by one member within 10 min where the first card's mint failed: the first card adopts the second card's coupon (that card's reward was lost before this change anyway, OR-1)"
  - "M3 on prod: prod coupons grants not read; assumed the Supabase default (table grants to anon/authenticated) as on local"
review_focus:
  - "supabase/migrations/108_stamp_card_reward_issue.sql: the column-privilege DO block (REVOKE table INSERT/UPDATE + column GRANT)"
  - "src/application/adopt-legacy-stamp-reward-coupon.ts and its repository: window bounds and filters"
  - "src/application/issue-stamp-card-reward.ts: findRewardById, retry-only adoption, best-effort logIssue"
scope_drift: []
in_flight: []
next_step: "Re-review round 1 (C1, I1, M1, M3). At the Eats365 release: migration 108, then the Forge job (no manual SQL). Remove the I1 adoption one release later."
---

Notes:
- M2 not touched (brief: out of scope).
- Integration 5db591fd… and member cf793669… untouched; the tests deleted only the restaurants they created (0 'EATS-005' restaurants left).
- The owner's :3130 app and the tunnel were not stopped. AGENTS.md and supabase/.temp/cli-latest left as they were.

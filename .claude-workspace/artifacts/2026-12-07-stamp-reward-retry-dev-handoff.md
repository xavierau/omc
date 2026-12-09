---
id: artifacts/2026-12-07-stamp-reward-retry-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
item: EATS-005
state: done
brief: inline (brief-v1 EATS-005, main 2026-12-07)
base: 4f8aecc0a2714f476feca672eee4ded028494120
head: 339dba2e5327b6cf4b9978da141b8a90127e168a  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/eats365-stamp-reward-retry
pr: https://github.com/xavierau/omc/pull/267 (base feature/eats365-p2-pos-stamps)
pushed: true
stage: poc
suite_changed: "new: 15 DB tests, 20 unit tests; complete-stamp-card.test.ts rewritten (it mocked mintAndDeliverReward, which completeCard no longer calls); same cases kept + 3 added (already_issued sends nothing, failed issue propagates, POS sends nothing). One test-helper fix after red (NULL concatenation in issuedState), no assertion changed"
gate: {result: pass, log: tests/evidence/2026-12-07-stamp-reward-retry/ac7-gate.log}
next: {owner: main, action: "dispatch the review of PR #267 (range 4f8aecc0..head)"}
blockers: []
refs: [specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, plans/2026-12-07-stamp-reward-retry, artifacts/2026-12-07-stamp-reward-retry-impl, tests/evidence/2026-12-07-stamp-reward-retry, kanban:EATS-005]
---
ac:
  AC-1: {result: pass, evidence: "stamp-reward-retry.postgrest.db.test.ts 'AC-1 (R2) POS path' and 'AC-1 (R2) staff path': createCoupon forced to reject once on the completing call -> 0 coupons, card unissued; one reconcile -> exactly 1 coupon 'reward|Free coffee|fixed_amount|30|COF30|[condition total_price 50]|14 days' on the card's member/restaurant, card issued and linked; red.log (module missing), green-db.log"}
  AC-2: {result: pass, evidence: "postgrest 'AC-2 (R1, R4)': immediate + 2 reconcile runs + 2 concurrent issues -> 1 coupon, 1 reward_redeem (no retry flag); 'two concurrent first issues' -> [already_issued, issued], 1 coupon, 1 event retry=true; db.test 'second coupon -> unique violation' and grants row: stamp_card_reward_issued authenticated=false anon=false prosecdef=true search_path=public, pg_temp. red.log: 4 psql failures before 108"}
  AC-3: {result: pass, evidence: "cron route.test.ts: no / 'Bearer wrong' / 'Basic <secret>' / bare secret / unset secret ('Bearer undefined', 'Bearer ') -> 401, reconcile not called; postgrest 'grace period', 'batch limit' (limit 2 of 3, then the third), 'reward no longer exists' (marked failed, second run failed=0, 0 coupons); reconcile-stamp-rewards.test.ts logs card ids only"}
  AC-4: {result: pass, evidence: "postgrest 'AC-4': POS completion + reconcile issue -> 0 calls to any messaging send fn; a fresh staff completion -> sendTextMessage 1, sendImageMessage 1; a later reconcile adds none; complete-stamp-card.test.ts (already_issued -> no deliver; POS -> no deliver)"}
  AC-5: {result: pass, evidence: "db.test 'applies twice in one rolled-back transaction'; 'a card completed before 108 is backfilled issued and is not in the reconcile's scan' (rolled back); 'a coupon for a backfilled card is refused as already issued'; postgrest 'AC-5 (R6)' reconcile mints nothing for a marked card; migration-108-local.log"}
  AC-6: {result: pass, evidence: "ac6-live-walk.log + ac6-app-log.log: own next dev :3157 + curl; POS close w-2 completes the card under a local-only DB fault -> after-commit 'stamp card reward failed'; /member/query coupon_list []; cron 401 without / wrong Bearer; cron with Bearer -> stampRewardsIssued 1; /member/query lists the COF30 coupon; second cron -> 0; cleanup 0 rows"}
  AC-7: {result: pass, evidence: "ac7-gate.log: tsc --noEmit exit 0; full vitest 836 files passed, 37 skipped, 0 failed (no pre-existing failures); ac7-push.log: ls-remote == HEAD 339dba2e, PR #267 into feature/eats365-p2-pos-stamps, that branch still 4f8aecc0"}
decisions:
  - "R1 as a partial unique index on coupons.stamp_card_id; the card marker is written by an AFTER INSERT trigger on coupons in the same statement [decide_yourself: link lives on coupons]"
  - "Trigger refusals: already issued/failed -> SQLSTATE 23505 (classified like the index conflict); wrong member/restaurant or not completed -> P0001 (a bug, propagates)"
  - "Grace 10 min, batch 50, oldest first [decide_yourself]"
  - "Live-run fault = a temporary local DB trigger refusing coupon inserts for the walk's member; no code hook [decide_yourself]"
  - "Reconcile takes deps (stampRewardDeps), and the repository listing takes an optional restaurantIds used only by tests, so DB tests never scan the owner's rows"
  - "Immediate path with a missing reward: marks the card failed, then throws as before"
  - "active/reviews.md did not exist in the tree; created it with the r2 line and the superseded line (the main checkout has an untracked file of the same name)"
failed: []
invariants:
  - "At most one coupon per card (unique index), whatever the callers"
  - "A coupon linked to a card always marks that card issued in the same insert"
  - "reward_redeem is written only by the call whose insert succeeded"
unverified:
  - "A crash between the coupon insert and emitEvent loses that event (coupon and marker kept); not exercised"
  - "Release window: a card completed by the old code between migration 108 and the restart has an unlinked coupon and no marker; the reconcile would mint a second. README pre-check covers it; not automated"
  - "next start on the Forge box: walked on next dev only"
review_focus:
  - "supabase/migrations/108_stamp_card_reward_issue.sql: trigger, 23505 reuse, backfill"
  - "src/application/issue-stamp-card-reward.ts and isStampCardRewardConflict in mint-and-deliver-reward.ts"
  - "src/application/complete-stamp-card.ts: deliver only after a fresh issue"
scope_drift: []
in_flight: []
next_step: "Review of PR #267; at the Eats365 release: migration 108, the README pre-check, then the Forge job."
---

Notes:
- Migration 108 applied twice to local Supabase 127.0.0.1:55622 and recorded as version 108 (`migration-108-local.log`). Local had 0 stamp cards, so the backfill changed no row.
- The owner's `next dev -p 3130` (this tree, local Supabase, no CRON_SECRET) was left running; it picks up this branch's code by hot reload. The walk used its own APFS clone on :3157, stopped after.
- No row of integration 5db591fd…, member cf793669… or their coupons and cards was changed; every test and the walk deleted only the restaurants they created (0 rows left).
- AGENTS.md and supabase/.temp/cli-latest left as they were.

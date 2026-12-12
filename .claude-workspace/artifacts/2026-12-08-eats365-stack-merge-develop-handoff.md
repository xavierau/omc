---
id: artifacts/2026-12-08-eats365-stack-merge-develop-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-08
status: active
supersedes: null
superseded_by: null
item: EATS-001
state: done
brief: inline (brief-v1 EATS-001 stack merge develop, main 2026-12-08)
base: 428d7f97981ed3d6a58066d2cda840cae5ead507
head: 02735a22  # top merge commit; the records commit on top is verified in the returned handoff block
branch: feature/eats365-stamp-reward-retry
pr: "#259 #262 #264 #266 #267 (no PR merged, none retargeted)"
pushed: true
stage: poc
suite_changed: "merge resolution only: update-coupon.test.ts takes #263's find-first cases and mocks the scoped lookup in the slice's two till-terms cases; in-memory-supabase.ts (the #263 route-test fake) gains .is(column, null). No assertion removed or weakened."
gate: {result: pass, log: tests/evidence/2026-12-08-eats365-stack-merge-develop/}
next: {owner: main, action: "review the pos-terms-forms merge commit e452acbf (the only source-conflict merge), then merge the stack bottom-up per the owner's 'merge when ready'"}
blockers: []
refs: [plans/2026-12-03-eats365-roadmap, reviews/2026-12-07-stamp-reward-retry-r2-rereview, kanban:EATS-001, kanban:SEC-006]
---
ac:
  AC-1: {result: pass, evidence: "push.log: each branch pushed fast-forward from the brief's origin head, ls-remote == local for all five; merge-tree --write-tree origin/develop origin/<branch> clean for all five; gh pr view 259 mergeable (see returned block)"}
  AC-2: {result: pass, evidence: "this file: § Conflicts per branch and § #263 functions after the merge"}
  AC-3: {result: pass, evidence: "gate-tsc.log exit 0; gate-vitest-full.log 842 files passed / 37 skipped, 9999 tests passed / 425 skipped, 0 failed (so no pre-existing failure to prove on 24cd6516); db-eats365.log 10 files / 161 tests passed on local Supabase :55622 (migrations to 108); db-pos-terms-verbose.log 51/51 with named cases"}
decisions:
  - "kanban.json: merged per task id with a 3-way script (base/ours/theirs from the index stages); pre-existing duplicate ids (WAQ-001..013, SEC-002) keyed by id+column+nth. Each merge checked: every task equals the side that changed it, top-level updated_at takes the later date [decide_yourself]"
  - "INDEX.md / poc-log.md: union of both sides' lines, ours first [decide_yourself]"
  - "Where #263 and the slice both scoped the same write, #263's function name and signature win and the slice's feature (posTerms) moves into it; the slice's duplicate scoped function is deleted"
  - "coupons/[id] PATCH: the slice's isValidUUID guard was dropped. With #263's find-first, findCouponByIdForRestaurant returns null on PostgREST's 22P02, so a non-UUID id still answers 404 (DB test 'minor 3: PATCH with a non-UUID id -> 404' passes); the guard broke #263's route tests, which use non-UUID fixture ids"
  - "resource-lock supabase-whatsapp-crm run with --keep so the lock's teardown could not stop the owner's local Supabase (project whatsapp-crm-w4)"
failed: []
invariants:
  - "No unscoped findCouponById, updateCoupon or updateRewardForRestaurant on any branch (grep: 0)"
  - "Every reward/coupon write from a dashboard route filters on restaurant_id"
unverified:
  - "Browser walk of the reward and coupon forms after the merge: not run (the merge changed no UI; route + PostgREST tests cover the paths)"
review_focus:
  - "e452acbf src/application/update-coupon.ts: find-first, then validation, then parsed posTerms; raw posTerms filtered out of changes"
  - "e452acbf src/infrastructure/supabase/repositories/reward-repository.ts: git had auto-merged #263's scoped signature onto the slice's UNSCOPED body; resolved to one scoped updateReward"
scope_drift: []
in_flight: []
next_step: "Merge #259 into develop, then each PR in stack order; each branch already contains develop 24cd6516."
---

## Conflicts per branch

Merge commits (local == origin after push):

| step | branch | merge commit | merged in |
|---|---|---|---|
| 1 | feature/eats365-p1-crm-core | e0b88ca1 | origin/develop 24cd6516 |
| 2 | feature/eats365-p2-dashboard-connect | fc4c68cc | p1-crm-core e0b88ca1 |
| 3 | feature/eats365-p2-pos-terms-forms | e452acbf | dashboard-connect fc4c68cc |
| 4 | feature/eats365-p2-pos-stamps | 1fff1d64 | pos-terms-forms e452acbf |
| 5 | feature/eats365-stamp-reward-retry | 02735a22 | pos-stamps 1fff1d64 |

### 1. p1-crm-core ← develop
- `.claude-workspace/INDEX.md` (Reviews, Artifacts), `.claude-workspace/poc-log.md`: independent appended lines; union.
- `.claude/kanban.json`: `updated_at` and BOOK-014 moved out of in_progress on develop next to EATS-001 added here; per-task merge (diff from ours == develop's own diff, 213+/157-).
- No textual source conflict, but one merge interaction: P1 filters coupon redemptions on `rolled_back_at IS NULL` (`.is(...)`), and #263's in-memory Supabase fake had no `.is`, so the coupon detail and redemptions route tests 500'd. Fix in the merge commit: `src/app/api/dashboard/__tests__/in-memory-supabase.ts` gains `.is(column, null)` (a missing column reads as NULL).

### 2. dashboard-connect ← p1
- `poc-log.md`: union. `kanban.json`: per-task merge. No source conflict.

### 3. pos-terms-forms ← dashboard-connect (the source conflicts)
- `src/infrastructure/supabase/repositories/reward-repository.ts`: the slice kept unscoped `updateReward(id, changes)` and added `updateRewardForRestaurant`. Git auto-merged #263's scoped signature onto the slice's unscoped body (`.eq('id', id)` only). Resolved to one `updateReward(id, restaurantId, changes): Promise<Reward | null>` filtered on `restaurant_id`, built with the slice's `rewardUpdate` (which writes posTerms); `updateRewardForRestaurant` deleted; `rewardUpdate` typed without `restaurantId`.
- `src/infrastructure/supabase/repositories/coupon-repository.ts`: kept #263's `toCouponUpdate` and `updateCouponForRestaurant`, now accepting `posTerms`; the slice's unscoped `updateCoupon` and its duplicate `updateCouponForRestaurant` deleted. `findCouponById` stays removed (auto-merged).
- `src/app/api/dashboard/rewards/route.ts`: #263's `UUID_REGEX` check and scoped `updateReward` on PUT and DELETE; the slice's `isValidUUID` import dropped (same check twice); the slice's posTerms parsing on POST/PUT and shared `mapRowToReward` kept.
- `src/application/update-coupon.ts`: #263's scoped lookup first (`NOT_FOUND`), then validation, then the slice's posTerms parse; the slice's filter keeps the raw `posTerms` input and undefined fields out of the write.
- `src/application/create-coupon.ts`: both: the slice's posTerms check and #263's `findMemberByIdAndRestaurant` member check.
- `src/app/api/dashboard/coupons/[id]/route.ts`: identical status line, #263's form. The slice's `isValidUUID` guard on PATCH removed (decision above); `posTerms: body.posTerms` kept.
- `src/application/__tests__/update-coupon.test.ts`: #263's find-first tests (not_found with no write, scoped update returns null) plus the slice's till-terms tests, which now mock the scoped lookup.
- `kanban.json`: per-task merge.

### 4. pos-stamps ← pos-terms-forms
- `kanban.json` only; per-task merge.

### 5. stamp-reward-retry ← pos-stamps
- `poc-log.md`: union. `kanban.json`: per-task merge.

## #263 functions after the merge (top branch 02735a22; same on branches 3-5, 1-2 carry develop's file unchanged)

| #263 item | lives at | covered by |
|---|---|---|
| `updateReward(id, restaurantId, changes)` | `src/infrastructure/supabase/repositories/reward-repository.ts:121`; called by `rewards/route.ts` PUT :96, DELETE :112 | `rewards/__tests__/rewards-tenant-scope.route.test.ts`; DB `rewards/__tests__/pos-terms.postgrest.db.test.ts` AC-5 (another restaurant's reward -> 404, own -> 200) |
| `findCouponByIdForRestaurant` | `coupon-repository.ts:53`; called by `get-coupon-detail.ts:18`, `update-coupon.ts:28`, `coupons/[id]/toggle/route.ts:18`, `coupons/[id]/redemptions/route.ts:13` | `coupons/[id]/__tests__/coupon-tenant-scope.route.test.ts`, `coupon-toggle-redemptions-tenant-scope.route.test.ts`, `application/__tests__/get-coupon-detail.test.ts`, `update-coupon.test.ts`; DB `coupons/__tests__/pos-terms.postgrest.db.test.ts` AC-5 and minor 3 |
| `updateCouponForRestaurant` | `coupon-repository.ts:202`; called by `update-coupon.ts:45`, `toggle/route.ts:21` | same as above |
| `updateReceiptStatusForRestaurant` | `receipt-repository.ts:72`; called by `receipts/flagged/route.ts:35` | `receipts/flagged/__tests__/flagged-tenant-scope.route.test.ts` |
| coupon POST member check | `src/application/create-coupon.ts:44` (`findMemberByIdAndRestaurant`) | `coupons/__tests__/coupon-create-tenant-scope.route.test.ts` |
| UUID check on reward routes | `rewards/route.ts:10` (`UUID_REGEX`), used at :83 (PUT) and :111 (DELETE) | `rewards-tenant-scope.route.test.ts` (non-UUID id on PUT/DELETE -> 404); DB 'minor 3: PUT with a non-UUID id -> 404' |
| removal of unscoped `findCouponById` / `updateCoupon` | absent on all five branches | grep over `src` and `scripts`: 0 hits; `tsc --noEmit` exit 0 |

## Evidence
`tests/evidence/2026-12-08-eats365-stack-merge-develop/`: `gate-tsc.log`, `gate-vitest-full.log`, `db-eats365.log`, `db-pos-terms-verbose.log`, `push.log`.

Notes:
- Touched-file vitest runs after each merge (scoping tests + that branch's slice tests) all green; numbers are in this session's run, not logged per branch.
- The owner's :3130 dev server, the tunnel and the local Supabase were not stopped. AGENTS.md and supabase/.temp/cli-latest left unstaged. Integration 5db591fd… and member cf793669… untouched (DB tests create and delete their own restaurants).

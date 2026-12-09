---
id: reviews/2026-12-09-eats365-stack-merge-develop-review
type: review
author: verifier
mode: re-review
created: 2026-12-09
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-08-eats365-stack-merge-develop-handoff, reviews/2026-12-04-sec-reward-coupon-scope-r2-rereview, reviews/2026-12-04-eats365-p2-pos-terms-r2-rereview, kanban:EATS-001, kanban:SEC-006]
---
# Code Review: EATS-001 stack merge of develop 24cd6516 (#263 tenant scoping) into the five Eats365 branches

## Summary

Merging develop 24cd6516 into the five stacked branches kept #263's tenant scoping. No branch has an unscoped findCouponById, updateCoupon or updateRewardForRestaurant. On e452acbf, the only merge with source conflicts, every reward and coupon read or write from a dashboard route filters on `restaurant_id`. Another restaurant's id gets a 404 and its row stays unchanged. Till terms are still saved through the scoped functions, and the mint still copies them. Branches 1 and 2 carry develop's #263 source files byte-identical; the one exception is the in-memory test fake, which gains `.is`. kanban.json kept every task on all five merges.

Independent checks ran in a temporary detached worktree (removed afterwards); the owner's tree, its :3130 app, the tunnel and local Supabase were not touched:
- #263 route and use-case tests on e0b88ca1, fc4c68cc, e452acbf and fc1b7465.
- pos-terms DB tests and the reward-mint DB test on e452acbf and fc1b7465 (resource-lock `--keep`).
- A verifier probe through real PostgREST: malformed and foreign ids on coupon PATCH/GET and reward PUT/DELETE.
- Four mutation checks on the fake and the scoping.
- `tsc --noEmit` on e452acbf.

Branch heads on origin match the brief: e0b88ca1, fc4c68cc, e452acbf, 1fff1d64, fc1b7465. origin/develop is still 24cd6516, and every branch contains it (0 develop commits missing). Each PR's merge commit into develop therefore has the branch's tree, so every intermediate develop state is the corresponding branch head reviewed here.

## Per-branch scoping grep

`git grep -P '\bfindCouponById\b|\bupdateCoupon\b|updateRewardForRestaurant|\bupdateReward\b' <head> -- src scripts`, excluding `__tests__`:

| head | unscoped findCouponById | unscoped updateCoupon | updateRewardForRestaurant | updateReward call sites | discarded `await getTenantContext()` under src/app/api/dashboard |
|---|---|---|---|---|---|
| 24cd6516 (develop) | 0 | 0 | 0 | rewards/route.ts:100,116 `(body.id, restaurantId, …)` | 0 |
| e0b88ca1 | 0 | 0 | 0 | :100,:116 scoped | 0 |
| fc4c68cc | 0 | 0 | 0 | :100,:116 scoped | 0 |
| e452acbf | 0 | 0 | 0 | :96,:112 scoped; def reward-repository.ts:108 filters `.eq('id').eq('restaurant_id')` | 0 |
| 1fff1d64 | 0 | 0 | 0 | :96,:112 scoped | 0 |
| fc1b7465 | 0 | 0 | 0 | :96,:112 scoped; def reward-repository.ts:121 | 0 |

`findCouponByIdForRestaurant` and `updateCouponForRestaurant` are the only coupon lookup and update reached from dashboard routes on every head. `updateReceiptStatusForRestaurant` and receipts/flagged are byte-identical to develop on all five heads.

## Focus 1-7

| # | focus | result | evidence |
|---|---|---|---|
| 1 | e452acbf resolution keeps #263 scoping | PASS | Remerge-diff of e452acbf: reward-repository has one `updateReward(id, restaurantId, changes)`, filtered on `restaurant_id`, returning null on no match; the unscoped body git auto-merged is gone. coupon-repository has one `updateCouponForRestaurant` (:201-214); `toCouponUpdate` maps only known keys, so no arbitrary column reaches the write. update-coupon.ts:28-29 runs the scoped find first, and :45 is the scoped write. rewards/route.ts:83/111 checks `UUID_REGEX`, then the scoped update, then 404. create-coupon.ts:44 keeps #263's member check. Tests: 46/46 on e452acbf and fc1b7465. Verifier probe: a foreign coupon id, including upper-cased, gets 404 with every coupon row of both test restaurants md5-identical before and after; a foreign reward id on PUT and DELETE gets 404 with the row unchanged. Mutation M3 (drop `restaurant_id` from updateReward): 2 rewards-tenant-scope tests fail. Mutation M4 (drop the find-first and the scoped filter in update-coupon): 2 tests fail. |
| 2 | dropped `isValidUUID` guard on coupons/[id] PATCH | PASS | With the scoped find-first, PostgREST's 22P02 makes `findCouponByIdForRestaurant` return null, so the route answers 404 (coupon-repository.ts:61). Probe through real PostgREST on e452acbf and fc1b7465, 10 malformed ids (`not-a-uuid`, a quote-injection string, a 35-char prefix, a UUID plus `x`, a PostgREST-filter-shaped id, `%`, `*`, `null`, `eq.<uuid>`, empty), each with a body that sets description, isActive, maxUses and posTerms. Every one got 404 `{"error":"Coupon not found."}`. The row snapshot was unchanged, 0 rows anywhere carried the marker description, and `console.error` was never called, so no 500 path ran. Malformed GET also gets 404. |
| 3 | till terms saved on reward and coupon create/update through the scoped functions; mint copies them | PASS | reward POST passes `posTerms` to `createReward` (route.ts:57-64); PUT passes it into the scoped `updateReward` (`rewardUpdate` :135). Coupon POST passes it to create-coupon.ts:40-58; PATCH passes it to update-coupon.ts:39-45 and then `toCouponUpdate` :195. mint-and-deliver-reward.ts copies `reward.posTerms` into the coupon params. DB tests AC-3/AC-5 (rewards and coupons pos-terms) and the reward-mint DB test pass on both heads: 54/54 on e452acbf, 59/59 on fc1b7465 including the probe. Probe: PATCH of an own coupon with posTerms gets 200 and `pos_discount_code` is stored. |
| 4 | fake `.is()` cannot make a #263 scoping test pass vacuously | PASS | `.is` only adds a narrowing filter (in-memory-supabase.ts:53-56); every `.is` in src passes `null`. Cross-tenant 404s come from the coupon lookup, which has no `.is`. Mutation M1 (`.is` drops every row): the two own-restaurant positive tests fail, so over-filtering is caught. Mutation M2 (`.is` as a no-op): all pass, so the fake's rolled-back filtering is not exercised by these tests (minor m1). |
| 5 | kanban.json per-task merge | PASS | 3-way script keyed by task id, using base = merge-base. Each task's merged value equals the side that changed it, with 0 mismatches and 0 tasks changed on both sides. Task-entry counts (base/ours/theirs/merged): e0b88ca1 223/225/224/226, fc4c68cc 225/226/226/227, e452acbf 226/227/227/228, 1fff1d64 227/229/228/230, 02735a22 229/230/230/231. Every develop (id, column) pair is present on all five heads. The only field changed on both sides is the top-level `updated_at`, which takes the later date (e0b88ca1 → 2026-12-04, 1fff1d64 → 2026-12-06). No test file was deleted by any merge, relative to either parent. |
| 6 | branches 1-2 carry develop's #263 behaviour unchanged | PASS | `git diff 24cd6516 <head>` over all 21 #263 src files: e0b88ca1 and fc4c68cc differ only in in-memory-supabase.ts (+5, `.is`). #263 tests on both: 28/28. |
| 7 | #263 route tests + pos-terms DB tests on e452acbf and fc1b7465 | PASS | Unit: 9 files, 46/46 on each head. DB, under `resource-lock.py supabase-whatsapp-crm --keep`, local Supabase :55621/:55622, migrations at 108: e452acbf 3 files 54/54; fc1b7465 4 files 59/59 (the 3 files plus the probe). `tsc --noEmit` on e452acbf: 0 project errors; the one error was in the verifier's own probe file, which has since been removed. No test rows were left behind: 0 probe or eats003 restaurants after the runs. |

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None.

## 🟢 Minor (Optional)

- **m1** `src/app/api/dashboard/__tests__/in-memory-supabase.ts:53-56`: no route-test fixture sets `rolled_back_at`, so the `.is` filter is never exercised. Mutation M2 (the filter as a no-op) still passes all tests. A regression that drops `.is('rolled_back_at', null)` from `getRedemptionCount` or `getRedemptionsForCoupon` would show rolled-back redemptions in the dashboard and would not be caught here. To show it: replace the filter with a no-op and the 9 tenant-scope tests stay green. Fix: give one redemption fixture `rolled_back_at` and assert it is excluded from the count and the list. This is not a scoping risk and was not introduced by the merge resolution.
- **m2** `src/app/api/dashboard/coupons/__tests__/pos-terms.postgrest.db.test.ts:180-184` ('minor 3'): the test asserts only the 404, not that nothing was written. It now guards the dropped `isValidUUID` check on its own, so it should assert the coupon rows are unchanged, as the verifier probe did with an md5 snapshot of the rows.
- **m3** The dev ran its gates (tsc and full vitest) only on 02735a22. This review ran tsc on e452acbf and the #263 tests on e0b88ca1 and fc4c68cc. `tsc --noEmit` has not been run on e0b88ca1, fc4c68cc or 1fff1d64 (unconfirmed; looked in: the dev evidence folder and this run). The risk is low: the only src changes those merges brought are develop's own files plus the fake, and the grep finds no caller of the removed functions. Run CI on each PR before it merges.

## ✅ Strengths

- The resolution is one scoped implementation per write, with the slice's duplicate scoped functions deleted rather than kept beside #263's.
- update-coupon checks the coupon exists in the caller's restaurant before validating, so a foreign id answers 404 even with invalid input. Nothing distinguishes "exists elsewhere" from "does not exist".
- update-coupon builds the write from the parsed terms only, so raw `posTerms` and undefined fields never reach `toCouponUpdate`.
- The kanban merge is per task id and keeps both sides' changes; the 3-way check found no dropped or reverted task.

## Open Questions

- The PRs are stacked: #262 is based on p1-crm-core, #264 on dashboard-connect, and so on (`gh pr list`). Merging "into develop in order" needs each PR retargeted to develop after its predecessor merges. If one is merged while still based on the predecessor branch, it lands in that branch and not in develop.
- Pre-existing, untouched by this merge: `redeem-reward.ts:29` (`getRewardById(params.rewardId)`) and `issue-stamp-card-reward.ts:37` (`findRewardById`) look rewards up by id only. This is the WhatsApp and stamp path, not a dashboard route, so it is out of SEC-006's scope; whether a member could redeem another restaurant's reward is not checked here.
- Pre-existing #263 design: `findCouponByIdForRestaurant` returns null on any DB error, so a transient database failure answers 404 instead of 500 on coupon GET/PATCH/toggle/redemptions.
- `INDEX.md` was not updated: the brief's `files_allowed` lists only this file.

## Verdict: APPROVED

## Next Steps

- Merge bottom-up as planned, retargeting each PR to develop before merging it, and confirm CI is green on each PR (m3).
- Optional follow-ups: m1 and m2 (test strength), as a small test-only item.

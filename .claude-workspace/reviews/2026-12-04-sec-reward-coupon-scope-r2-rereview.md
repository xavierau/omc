---
id: reviews/2026-12-04-sec-reward-coupon-scope-r2-rereview
type: review
author: verifier
mode: re-review
created: 2026-12-04
status: active
supersedes: reviews/2026-12-04-sec-reward-coupon-scope-review
superseded_by: null
related: [reviews/2026-12-04-sec-reward-coupon-scope-review, artifacts/2026-12-04-sec-reward-coupon-scope-r2-dev-handoff, kanban:SEC-006, kanban:SEC-003, github:#263]
---
# Code Review: SEC-006 round 2, the four remaining handlers scoped by restaurant (PR #263)

## Summary

The range is `8f53e20f..4a512f32`: code in `66518990`, docs in `4a512f32`. It matches the PR #263 head on origin (`gh pr view 263` headRefOid `4a512f32…`, base `develop`, OPEN), so the escalation condition does not apply.

All four Important items and Minor 1 from the prior review are closed, and so is Minor 3. Each handler now passes the caller's restaurant id into the query itself. Another restaurant's id gets 404, or 400 for the POST member, with no write and no foreign data in the response. The two removed repository functions have no caller left in `src` or `scripts`. Own-restaurant responses keep their status and body shape. The r1 handlers are unchanged in r2 apart from the reward UUID guard, and their tests still pass. A real PostgREST run confirms the new receipt update chain: 0 rows for another restaurant with the row unchanged, 1 row for its own restaurant.

No new 🔴 or 🟡 findings.

### Prior items

| Prior | Status | Evidence (HEAD `4a512f32`) |
|---|---|---|
| 🟡 1: toggle PATCH unscoped | **Closed** | `coupons/[id]/toggle/route.ts:16` takes `restaurantId`. `:18` `findCouponByIdForRestaurant(id, restaurantId)` → `coupon-repository.ts:49-58` `.eq('id').eq('restaurant_id').maybeSingle()`. On no match, `:19` returns 404 before any write. `:21` `updateCouponForRestaurant(id, restaurantId, …)` → `coupon-repository.ts:197-210` scoped update. `:22` returns 404 when the row is gone between the read and the write. Test: `coupon-toggle-redemptions-tenant-scope.route.test.ts`. The foreign coupon gets 404 and stays `toEqual(before)`. The own coupon gets 200 and flips `is_active`. |
| 🟡 2: redemptions GET unscoped | **Closed** | `coupons/[id]/redemptions/route.ts:11,13-16`: the coupon is resolved by the scoped lookup, and no match returns 404 before `getRedemptionsForCoupon` runs. A non-UUID id also returns 404, because the lookup maps any error to null. Test: the foreign coupon gets 404, and the body contains neither that restaurant's member name nor its redemption id. The own coupon gets 200, `total 1`, with `memberName` present. |
| 🟡 3: flagged-receipt PATCH unscoped | **Closed** | `receipts/flagged/route.ts:23,35-38` → new `receipt-repository.ts:72-87` `updateReceiptStatusForRestaurant`: `.update({status}).eq('id').eq('restaurant_id').select('id')`, with `rows > 0` as the boolean result. False returns 404. `updateReceipt` is unchanged, and its 5 non-dashboard callers (`receipt-confirmation.ts:56`, `process-receipt.ts`, `award-points.ts:41`, `verify-receipt-layout.ts`) are untouched. **Real PostgREST** (local `whatsapp-crm-w4`, under `resource-lock.py supabase-whatsapp-crm`): the local `receipts` table has 0 rows, so I ran the identical chain on `coupons`, writing each row's own status back (no triggers on `coupons`). Another restaurant → `rows 0, error null`, row byte-equal before and after. Own restaurant → `rows 1`, status unchanged. Missing UUID → `rows 0`. Non-UUID → `22P02`, which throws and returns 500, the same as `updateReceipt` at base. A read-only schema check confirms `receipts.id`, `restaurant_id` are `uuid` and `status` is `text`, so the filter columns exist. Script: scratchpad `r2rev/receipt-check.cjs` / `table-check.cjs`. |
| 🟡 4: coupon POST `memberId` | **Closed** | `create-coupon.ts:38-40`: when `memberId` is truthy, `findMemberByIdAndRestaurant(input.restaurantId, input.memberId)` runs before the insert. The argument order matches `member-repository.ts:44-56` `(restaurantId, memberId)`, scoped `.eq('id').eq('restaurant_id')`. No match returns `{success:false,'Member not found.'}`, which `coupons/route.ts` maps to 400. A missing member and a foreign one get the same answer. `createCouponUseCase` has one caller (`coupons/route.ts:46`). Test: a foreign member gets 400 and the `coupons` table stays empty. The own member and the no-member cases both get 201 and write the row. A non-UUID or non-string `memberId` makes the lookup error, so it returns null and 400. |
| 🟢 1: reward non-UUID id 500 | **Closed** | `rewards/route.ts:9` `UUID_REGEX`. PUT `:92` and DELETE `:115` return `rewardNotFound()` (404) after the existing `id is required` 400. Tests: PUT and DELETE with `not-a-uuid` both get 404. The fake's opt-in `uuidColumns: ['id']` returns `22P02`, so these tests would have caught the old 500. |
| 🟢 2: fake lacks type errors and operators | Addressed (beyond ask) | `in-memory-supabase.ts`: `order` (no-op), `range` (slice, count = total before range, the PostgREST `count:'exact'` behaviour), lazy `insert`, and opt-in `uuidColumns`. Because the option is opt-in, the r1 tests' non-UUID fixtures are unaffected. |
| 🟢 3: unscoped `findCouponById`/`updateCoupon` still exported | **Closed** | Removed from `coupon-repository.ts`. `rtk proxy grep -rnE '\bfindCouponById\b|\bupdateCoupon\b' src scripts` → no matches (exit 1). This covers tests and mocks too. |

### Regression checks

- **The first four handlers** (reward PUT/DELETE, coupon GET/PATCH): `git diff 8f53e20f..4a512f32` is empty for `coupons/[id]/route.ts`, `update-coupon.ts`, `get-coupon-detail.ts` and `reward-repository.ts`. `rewards/route.ts` gains only the UUID guard. The r1 test `coupon-tenant-scope.route.test.ts` and the reward tests, now using UUID fixtures, pass.
- **Discarded context**: `rtk proxy grep -rnE '^\s*await (getTenantContext|requireTenantAdmin)\(\)' src/app/api` → no matches.
- **Callers of changed or new functions**: `updateReceiptStatusForRestaurant` has 1 caller (flagged route). `findMemberByIdAndRestaurant` adds the create-coupon caller next to `adjust-points.ts:54`. The signature is unchanged.
- **Own-restaurant responses**: toggle returns the mapped `Coupon`, redemptions returns `{redemptions,total,page,pageSize,totalPages}`, flagged returns `{status:'ok'}`, and POST returns 201 with the `Coupon`. All unchanged. Frontend callers: `dashboard/coupons/page.tsx:34` (toggle), `coupon-detail-panel.tsx:59` (redemptions) and `use-flagged-receipt-count.ts:8` (flagged). The changed codes apply only to foreign or missing ids.
- **Tests**: `npx vitest run tenant-scope create-coupon.test flagged` → 8 files, 32/32 pass. These are touched files only. I did not run the full suite or tsc; the dev's AC-2 reports both green.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None.

## 🟢 Minor (Optional)

1. **`coupon-detail-panel.tsx:59`**: `fetch(…/redemptions).then((r) => r.json())` does not check `res.ok`. For the panel's own coupons this is unreachable, except when a coupon disappears while the panel is open. The new 404 body `{error}` would then be read as a redemptions payload. Same as before for any error status; not a regression. No change needed for this PR.

## ✅ Strengths

- Every fix puts the scope in the query, not in a comparison after the fetch. Foreign and missing ids get the same answer, so the response does not reveal whether a row exists.
- The receipt fix adds a narrow scoped function instead of changing `updateReceipt`'s signature, so the 5 webhook and pipeline callers keep their behaviour.
- The toggle route also handles the case where the row is gone between the read and the write.
- The tests assert the foreign row's final state and the absence of foreign data in the body, not mock calls. The dev reports a RED run at `8f53e20f` (6 failing) before the fix.
- The removed functions leave no callers, so this kind of handler can't call them again.

## Open Questions

- `files_allowed` lists only this file, so I did not update `INDEX.md`, and I did not mark the prior review `superseded` (`status`/`superseded_by` in `reviews/2026-12-04-sec-reward-coupon-scope-review.md`). The main thread should do both when it commits this file.
- Local `receipts` had 0 rows, so the real-PostgREST check ran the identical chain on `coupons`. The receipt-specific parts (column names and types) were confirmed read-only from `information_schema`. No receipt row was inserted, to keep the shared local DB unchanged.
- The flagged PATCH accepts any receipt of the caller's own restaurant, not only `status = 'flagged'` ones. This existed at base, stays within one restaurant, and is outside this PR's scope. Noted for SEC-003 completeness only.
- The repo is public. The committed r1 review and the journal describe the now-closed gaps in neutral terms and give no procedures. Production still runs the unfixed code until release, which supports releasing promptly.

## Verdict: APPROVED

All prior Important items 1–4 and Minor 1 are closed with file:line evidence. There are no regressions in the first four handlers and no open 🔴 or 🟡.

## Next Steps

- Main thread: add the INDEX line, supersede the r1 review, and take the merge and release of PR #263 to the owner.
